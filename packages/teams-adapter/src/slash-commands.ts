import { randomUUID } from "node:crypto";
import type { AgentProfile } from "@hermes365/contracts";
import type { HermesGatewayClient } from "@hermes365/hermes-client";
import type { Hermes365Store } from "@hermes365/persistence";
import { sanitizeForTeams } from "@hermes365/auth";
import type { BotActivityResponse, ProactiveSender } from "./bot-handler.js";
import { buildSystemStatusCard } from "./cards.js";

/**
 * Built-in Teams slash commands extracted from TeamsBotHandler.handleActivity:
 * /status, /approvals, /projects, /pause, /resume, /skills, /agent, /help and
 * /propose-project are answered directly (no Hermes run is dispatched).
 * Returns null when the prompt is not a slash command so routing continues to
 * skill-invocation rewrite + dispatch in the handler. Pure collaborator:
 * side effects flow through the injected deps (proposal issuance stays with
 * proposal-handling.ts, injected here as a callback).
 */
export interface SlashCommandsDeps {
  store: Hermes365Store;
  hermesClient: HermesGatewayClient;
  proactiveSender: ProactiveSender;
  isOwner: (oid: string) => boolean;
  hasCollaboratorRole: (oid: string) => boolean;
  onPauseResume?: (action: "pause" | "resume") => Promise<void>;
  getSystemStatus?: () => Promise<{
    uptimeMs?: number;
    tunnelProvider?: string;
    tunnelConnected?: boolean;
    activeRuns?: number;
    alerts?: string[];
  }>;
  publicBaseUrl?: string;
  onEvent?: (event: { type: string; payload: Record<string, unknown> }) => void;
  issueProjectProposalCard: (params: {
    proposalId: string;
    name: string;
    objectives: string;
    recommendedAgents: string[];
    conversationId: string;
    serviceUrl: string;
    ttlSeconds?: number;
  }) => Promise<{ proposalId: string; slug: string; activityId: string | null }>;
}

export async function handleSlashCommand(
  deps: SlashCommandsDeps,
  params: {
    cleanedPrompt: string;
    routedProfileSlug: string;
    profiles: AgentProfile[];
    conversationId: string;
    serviceUrl: string;
    actorOid: string;
    tenantId: string;
    correlationId: string;
  },
): Promise<BotActivityResponse | null> {
  const { conversationId, serviceUrl, actorOid, tenantId, correlationId } = params;
  const profiles = params.profiles;
  const lowerCmd = params.cleanedPrompt.toLowerCase();
  if (lowerCmd === "/status" || lowerCmd === "status" || lowerCmd === "/ops" || lowerCmd === "ops") {
    const caps = await deps.hermesClient.probeCapabilities();
    const pending = deps.store.listPendingApprovals().length;
    const activeRunsFallback = deps.store.listActiveRuns().filter((r) => r.status !== "pending").length;
    const sys: {
      uptimeMs?: number;
      tunnelProvider?: string;
      tunnelConnected?: boolean;
      activeRuns?: number;
      alerts?: string[];
    } = deps.getSystemStatus ? await deps.getSystemStatus().catch(() => ({})) : {};
    const card = buildSystemStatusCard({
      gatewayReachable: caps.gatewayReachable,
      hermesVersion: caps.hermesVersion,
      tunnelProvider: sys.tunnelProvider,
      tunnelConnected: sys.tunnelConnected,
      uptimeMs: sys.uptimeMs,
      agentsCount: profiles.length,
      activeRunsCount: sys.activeRuns ?? activeRunsFallback,
      pendingApprovalsCount: pending,
      alerts: sys.alerts,
      publicBaseUrl: deps.publicBaseUrl,
    });
    await deps.proactiveSender.send({
      conversationId,
      serviceUrl,
      text: `Hermes 365 Status: Gateway ${caps.gatewayReachable ? `connected (${sanitizeForTeams(caps.hermesVersion ?? "v0.23.1")})` : "offline"} · ${profiles.length} agents discovered · ${pending} pending approval(s).`,
      card,
    });
    return { status: 200, body: { status: "command_handled", command: lowerCmd.replace(/^\//, "") } };
  }
  if (lowerCmd === "/approvals" || lowerCmd === "approvals") {
    const pending = deps.store.listPendingApprovals();
    const summary =
      pending.length === 0
        ? "No pending approvals."
        : pending
            .map(
              (a) =>
                `• [${a.riskLevel.toUpperCase()}] ${sanitizeForTeams(a.summary)} (${sanitizeForTeams(a.profileSlug)})`,
            )
            .join("\n");
    await deps.proactiveSender.send({ conversationId, serviceUrl, text: summary });
    return { status: 200, body: { status: "command_handled", command: "approvals", count: pending.length } };
  }
  if (lowerCmd === "/projects" || lowerCmd === "projects") {
    const projs = deps.store.listProjects();
    const summary =
      projs.length === 0
        ? "No projects registered yet. Open the Workspace tab to import existing Hermes projects."
        : projs
            .map(
              (p) =>
                `• ${sanitizeForTeams(p.name)} (${sanitizeForTeams(p.slug)}), board: ${sanitizeForTeams(p.hermesKanbanBoard ?? "default")}`,
            )
            .join("\n");
    await deps.proactiveSender.send({ conversationId, serviceUrl, text: summary });
    return { status: 200, body: { status: "command_handled", command: "projects", count: projs.length } };
  }
  if ((lowerCmd === "/pause" || lowerCmd === "/resume") && deps.onPauseResume) {
    const act = lowerCmd === "/pause" ? "pause" : "resume";
    if (!deps.isOwner(actorOid)) {
      deps.store.appendAuditEvent({
        correlationId,
        actorOid: actorOid,
        tenantId: tenantId,
        action: `system.${act}`,
        target: "hermes-gateway",
        outcome: "denied",
        metadata: { reason: "insufficient_role", surface: "teams-bot" },
      });
      await deps.proactiveSender.send({
        conversationId,
        serviceUrl,
        text: "Owner role required to pause or resume Hermes dispatch.",
      });
      return { status: 200, body: { status: "forbidden_role", command: act } };
    }
    await deps.onPauseResume(act);
    deps.store.appendAuditEvent({
      correlationId,
      actorOid: actorOid,
      tenantId: tenantId,
      action: `system.${act}`,
      target: "hermes-gateway",
      outcome: "allowed",
      metadata: { surface: "teams-bot" },
    });
    deps.onEvent?.({ type: `system.${act}d`, payload: { actorOid } });
    await deps.proactiveSender.send({
      conversationId,
      serviceUrl,
      text:
        act === "pause" ? "Emergency stop activated: Hermes cron/Kanban dispatch paused." : "Hermes dispatch resumed.",
    });
    return { status: 200, body: { status: "command_handled", command: act } };
  }
  if (lowerCmd === "/skills" || lowerCmd === "skills") {
    const activeProfile = profiles.find((p) => p.slug === params.routedProfileSlug);
    const skillList = activeProfile?.skills ?? [];
    const routedSlug = sanitizeForTeams(params.routedProfileSlug);
    const text =
      skillList.length === 0
        ? `No profile-specific skills listed for ${routedSlug}. Invoke any installed global Hermes skill with \`/<skill-slug> <prompt>\` or open the Capabilities tab.`
        : `Skills for ${routedSlug}: ${skillList.map((s) => `\`/${sanitizeForTeams(s)}\``).join(", ")}. Invoke with \`/<skill-slug> <prompt>\`.`;
    await deps.proactiveSender.send({ conversationId, serviceUrl, text });
    return { status: 200, body: { status: "command_handled", command: "skills", count: skillList.length } };
  }
  if (lowerCmd === "/agent" || lowerCmd === "agent") {
    await deps.proactiveSender.send({
      conversationId,
      serviceUrl,
      text: "Usage: `/agent <profile-slug> <prompt>`. Pick a slug from the Agents tab (e.g. `/agent chief-of-staff Summarize the portfolio`).",
    });
    return { status: 200, body: { status: "command_handled", command: "agent" } };
  }
  if (lowerCmd === "/help" || lowerCmd === "help") {
    await deps.proactiveSender.send({
      conversationId,
      serviceUrl,
      text: "Commands: `/status`, `/approvals`, `/projects`, `/skills`, `/propose-project <name>`, `/pause`, `/resume`, `/agent <slug> <prompt>`, `@<slug> <prompt>`, or `/<skill-slug> <prompt>`. Default routes to Chief of Staff.",
    });
    return { status: 200, body: { status: "command_handled", command: "help" } };
  }

  const proposeMatch = /^\/propose-project(?:\s+([\s\S]+))?$/i.exec(params.cleanedPrompt.trim());
  if (proposeMatch) {
    const proposedName = proposeMatch[1]?.trim().slice(0, 200) ?? "";
    if (!proposedName) {
      await deps.proactiveSender.send({
        conversationId,
        serviceUrl,
        text: "Usage: `/propose-project <project name>`. Sends a proposal card an owner can approve to provision the project.",
      });
      return { status: 200, body: { status: "command_handled", command: "propose-project" } };
    }
    if (!deps.hasCollaboratorRole(actorOid)) {
      deps.store.appendAuditEvent({
        correlationId,
        actorOid: actorOid,
        tenantId: tenantId,
        action: "project.proposal_issue",
        target: proposedName,
        outcome: "denied",
        metadata: { reason: "insufficient_role", surface: "teams-bot" },
      });
      await deps.proactiveSender.send({
        conversationId,
        serviceUrl,
        text: "Collaborator role required to issue project proposals.",
      });
      return { status: 200, body: { status: "forbidden_role", command: "propose-project" } };
    }
    const proposalId = `prop-${randomUUID()}`;
    let issued: Awaited<ReturnType<SlashCommandsDeps["issueProjectProposalCard"]>>;
    try {
      issued = await deps.issueProjectProposalCard({
        proposalId,
        name: proposedName,
        objectives: `Proposed from Teams chat (routed via ${params.routedProfileSlug}).`,
        recommendedAgents: [params.routedProfileSlug],
        conversationId,
        serviceUrl,
      });
    } catch (err) {
      deps.store.appendAuditEvent({
        correlationId,
        actorOid: actorOid,
        tenantId: tenantId,
        action: "project.proposal_issue",
        target: proposalId,
        outcome: "error",
        metadata: {
          reason: "send_failed",
          surface: "teams-bot",
          error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
        },
      });
      try {
        await deps.proactiveSender.send({
          conversationId,
          serviceUrl,
          text: "Could not deliver the proposal card (Teams delivery failed). Please retry.",
        });
      } catch {
        // Best-effort notice; the audit row above is the record.
      }
      return { status: 200, body: { status: "command_failed", command: "propose-project", proposalId } };
    }
    deps.store.appendAuditEvent({
      correlationId,
      actorOid: actorOid,
      tenantId: tenantId,
      action: "project.proposal_issue",
      target: proposalId,
      outcome: "allowed",
      metadata: { slug: issued.slug, surface: "teams-bot" },
    });
    return {
      status: 200,
      body: { status: "command_handled", command: "propose-project", proposalId, slug: issued.slug },
    };
  }

  return null;
}
