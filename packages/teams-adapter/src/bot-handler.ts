import { randomUUID } from "node:crypto";
import type { AgentProfile } from "@hermes365/contracts";
import {
  AllowlistPolicy,
  AuthorizationError,
  computeApprovalPayloadHash,
  generateApprovalNonce,
  isAllowedBotServiceUrl,
  sanitizeForTeams,
  wrapUntrustedExternalContent,
} from "@hermes365/auth";
import { HermesGatewayClient, HermesOfflineError } from "@hermes365/hermes-client";
import type { Hermes365Store } from "@hermes365/persistence";
import {
  buildAgentResponseCard,
  buildApprovalCard,
  buildApprovalDecisionReceiptCard,
  buildOfflineCard,
  type AdaptiveCardPayload,
} from "./cards.js";
import { parseMessageExtensionAction } from "./message-extensions.js";

export interface TeamsActivity {
  type: string;
  name?: string;
  id?: string;
  text?: string;
  value?: Record<string, unknown>;
  serviceUrl?: string;
  channelId?: string;
  conversation?: {
    id: string;
    tenantId?: string;
    conversationType?: string;
  };
  channelData?: {
    tenant?: { id?: string };
    channel?: { id?: string };
    team?: { id?: string };
  };
  from?: {
    id?: string;
    name?: string;
    aadObjectId?: string;
  };
  attachments?: Array<{
    contentType?: string;
    name?: string;
    contentUrl?: string;
  }>;
}

export interface OutgoingTeamsMessage {
  conversationId: string;
  serviceUrl: string;
  text?: string;
  card?: AdaptiveCardPayload;
}

export interface ProactiveSender {
  send(message: OutgoingTeamsMessage): Promise<{ activityId: string | null } | void>;
  updateActivity?(params: {
    conversationId: string;
    serviceUrl: string;
    activityId: string;
    card: AdaptiveCardPayload;
  }): Promise<void>;
}

export interface RoutingResult {
  profileSlug: string;
  cleanedPrompt: string;
  explicitlyTargeted: boolean;
}

/**
 * Strips Teams `<at>BotName</at>` tags and resolves explicit agent targeting
 * (`@slug ...` or `/agent slug ...`), falling back to conversation default or Chief of Staff.
 */
export function parseAgentRouting(params: {
  rawText: string;
  availableProfiles: AgentProfile[];
  defaultProfileSlug: string;
}): RoutingResult {
  const stripped = params.rawText.replace(/<at>[^<]*<\/at>/gi, "").trim();
  const slugSet = new Set(params.availableProfiles.map((p) => p.slug));

  const slashMatch = /^\/agent\s+([a-zA-Z0-9._-]+)\s+([\s\S]+)$/.exec(stripped);
  if (slashMatch?.[1] && slashMatch[2] && slugSet.has(slashMatch[1])) {
    return {
      profileSlug: slashMatch[1],
      cleanedPrompt: slashMatch[2].trim(),
      explicitlyTargeted: true,
    };
  }

  const atMatch = /^@([a-zA-Z0-9._-]+)\s+([\s\S]+)$/.exec(stripped);
  if (atMatch?.[1] && atMatch[2] && slugSet.has(atMatch[1])) {
    return {
      profileSlug: atMatch[1],
      cleanedPrompt: atMatch[2].trim(),
      explicitlyTargeted: true,
    };
  }

  return {
    profileSlug: params.defaultProfileSlug,
    cleanedPrompt: stripped,
    explicitlyTargeted: false,
  };
}

export interface TeamsBotHandlerOptions {
  store: Hermes365Store;
  allowlist: AllowlistPolicy;
  hermesClient: HermesGatewayClient;
  getProfiles: () => AgentProfile[];
  defaultChiefOfStaffSlug: string;
  proactiveSender: ProactiveSender;
  publicBaseUrl: string;
  approvalTtlSeconds: number;
  onEvent?: (event: { type: string; payload: Record<string, unknown> }) => void;
  onCreateKanbanTask?: (params: { boardSlug: string; title: string; body?: string }) => Promise<void>;
  onPauseResume?: (action: "pause" | "resume") => Promise<void>;
}

export interface BotActivityResponse {
  status: number;
  body: Record<string, unknown>;
}

export class TeamsBotHandler {
  constructor(private readonly options: TeamsBotHandlerOptions) {}

  async handleActivity(activity: TeamsActivity): Promise<BotActivityResponse> {
    const correlationId = randomUUID();
    const tenantId =
      activity.channelData?.tenant?.id ?? activity.conversation?.tenantId ?? undefined;
    const actorOid = activity.from?.aadObjectId ?? undefined;

    if (activity.serviceUrl && !isAllowedBotServiceUrl(activity.serviceUrl)) {
      this.options.store.appendAuditEvent({
        correlationId,
        actorOid: actorOid ?? "unknown",
        tenantId: tenantId ?? "unknown",
        action: "teams.activity",
        target: activity.serviceUrl,
        outcome: "denied",
        metadata: { reason: "disallowed_service_url" },
      });
      throw new AuthorizationError("Rejected untrusted Bot Framework serviceUrl.");
    }

    // Fail-closed tenant & owner allowlist check
    try {
      this.options.allowlist.assertAuthorized(tenantId, actorOid);
    } catch (err) {
      this.options.store.appendAuditEvent({
        correlationId,
        actorOid: actorOid ?? "unknown",
        tenantId: tenantId ?? "unknown",
        action: "teams.activity",
        target: activity.conversation?.id ?? "unknown",
        outcome: "denied",
        metadata: { reason: err instanceof Error ? err.message : "unauthorized" },
      });
      throw err;
    }

    // Activity replay protection
    if (activity.id && !this.options.store.claimActivityId(activity.id)) {
      return { status: 200, body: { status: "duplicate_ignored", activityId: activity.id } };
    }

    // Handle Adaptive Card approval submission
    if (activity.value?.action === "h365_approval") {
      return this.handleApprovalAction(activity, actorOid!, tenantId!, correlationId);
    }

    // Handle Adaptive Card clarification reply (h365_clarify)
    if (activity.value?.action === "h365_clarify") {
      const runId = typeof activity.value.runId === "string" ? activity.value.runId : "";
      const profileSlug = typeof activity.value.profileSlug === "string" ? activity.value.profileSlug : "";
      const answer = typeof activity.value.clarificationAnswer === "string" ? activity.value.clarificationAnswer.trim() : "";
      if (!runId || !profileSlug || !answer) {
        return { status: 400, body: { error: "Invalid clarification payload" } };
      }
      await this.options.hermesClient.submitClarification(profileSlug, runId, answer);
      this.options.store.appendAuditEvent({
        correlationId,
        actorOid: actorOid!,
        tenantId: tenantId!,
        action: "run.clarify",
        target: `${profileSlug}:${runId}`,
        outcome: "allowed",
      });
      return { status: 200, body: { status: "clarification_submitted", runId } };
    }

    // Handle Adaptive Card PR review or Project proposal decision
    if (activity.value?.action === "h365_pr_review" || activity.value?.action === "h365_proposal") {
      const decision = typeof activity.value.decision === "string" ? activity.value.decision : "acknowledged";
      const targetRef = String(activity.value.prUrl ?? activity.value.projectSlug ?? activity.value.target ?? "card");
      this.options.store.appendAuditEvent({
        correlationId,
        actorOid: actorOid!,
        tenantId: tenantId!,
        action: String(activity.value.action),
        target: targetRef,
        outcome: "allowed",
        metadata: { decision },
      });
      this.options.onEvent?.({
        type: String(activity.value.action),
        payload: { target: targetRef, decision, actorOid },
      });
      return { status: 200, body: { status: "card_action_recorded", action: activity.value.action, decision } };
    }

    // Handle Teams Message Extension fetchTask (returns interactive Adaptive Card Task Module)
    if (activity.type === "invoke" && activity.name === "composeExtension/fetchTask") {
      const commandId = String(activity.value?.commandId ?? "createTaskFromMessage");
      const msgPayload = (activity.value?.messagePayload ?? {}) as Record<string, unknown>;
      const bodyObj = (msgPayload.body ?? {}) as Record<string, unknown>;
      const preview = sanitizeForTeams(String(bodyObj.content ?? "")).slice(0, 500);
      const isDecision = commandId === "captureDecisionFromMessage";
      return {
        status: 200,
        body: {
          task: {
            type: "continue",
            value: {
              title: isDecision ? "Record Project Decision" : "Create Hermes Kanban Task",
              card: {
                contentType: "application/vnd.microsoft.card.adaptive",
                content: {
                  type: "AdaptiveCard",
                  $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
                  version: "1.5",
                  body: [
                    { type: "TextBlock", text: isDecision ? "Decision Title" : "Task Title", weight: "Bolder" },
                    { type: "Input.Text", id: "title", value: preview.split(/\r?\n/)[0]?.slice(0, 120) ?? "" },
                    { type: "TextBlock", text: isDecision ? "Rationale" : "Details", weight: "Bolder" },
                    { type: "Input.Text", id: "details", isMultiline: true, value: preview },
                  ],
                  actions: [{ type: "Action.Submit", title: isDecision ? "Save Decision" : "Create Task", style: "positive" }],
                },
              },
            },
          },
        },
      };
    }

    // Handle Teams Message Extension invoke actions (createTaskFromMessage / captureDecisionFromMessage)
    if (activity.type === "invoke" && activity.value?.commandId) {
      const commandId = String(activity.value.commandId);
      const messagePayload = (activity.value.messagePayload ?? {}) as Record<string, unknown>;
      const bodyObj = (messagePayload.body ?? {}) as Record<string, unknown>;
      const dataObj = (activity.value.data ?? {}) as Record<string, unknown>;
      const converted = parseMessageExtensionAction({
        commandId,
        messageId: String(messagePayload.id ?? activity.id ?? correlationId),
        messageText: String(dataObj.details ?? bodyObj.content ?? activity.text ?? ""),
        userTitle: typeof dataObj.title === "string" ? dataObj.title : typeof activity.value.title === "string" ? activity.value.title : undefined,
      });

      const channelId = activity.channelData?.channel?.id ?? null;
      const boundProject = channelId
        ? this.options.store.getProjectByTeamsChannel(channelId)
        : null;

      if (converted.kind === "decision" && boundProject) {
        const recorded = this.options.store.recordDecision({
          projectId: boundProject.id,
          title: converted.title,
          rationale: converted.body,
          recordedByOid: actorOid!,
        });
        return {
          status: 200,
          body: { status: "decision_recorded", decisionId: recorded.id, title: recorded.title },
        };
      }

      if (converted.kind === "task" && this.options.onCreateKanbanTask) {
        await this.options.onCreateKanbanTask({
          boardSlug: boundProject?.hermesKanbanBoard ?? "default",
          title: converted.title,
          body: converted.body,
        });
        return {
          status: 200,
          body: { status: "task_created", title: converted.title },
        };
      }

      return {
        status: 200,
        body: { status: "message_extension_converted", conversion: converted },
      };
    }

    if (activity.type !== "message") {
      return { status: 200, body: { status: "ignored_activity_type", type: activity.type } };
    }

    const conversationId = activity.conversation?.id;
    const serviceUrl = activity.serviceUrl;
    if (!conversationId || !serviceUrl) {
      return { status: 400, body: { error: "Missing conversation.id or serviceUrl" } };
    }

    const channelId = activity.channelData?.channel?.id ?? null;
    const boundProject = channelId
      ? this.options.store.getProjectByTeamsChannel(channelId)
      : null;

    const existingMapping = this.options.store.getConversationMapping(conversationId);
    const profiles = this.options.getProfiles();
    const defaultSlug =
      boundProject?.chiefAgentSlug ??
      existingMapping?.activeProfileSlug ??
      this.options.defaultChiefOfStaffSlug;

    const routing = parseAgentRouting({
      rawText: activity.text ?? "",
      availableProfiles: profiles,
      defaultProfileSlug: defaultSlug,
    });

    if (!routing.cleanedPrompt) {
      return { status: 200, body: { status: "empty_prompt_ignored" } };
    }

    // Handle built-in Bot slash commands directly (/status, /approvals, /projects, /pause, /resume, /help)
    const lowerCmd = routing.cleanedPrompt.toLowerCase();
    if (lowerCmd === "/status" || lowerCmd === "status") {
      const caps = await this.options.hermesClient.probeCapabilities();
      const pending = this.options.store.listPendingApprovals().length;
      await this.options.proactiveSender.send({
        conversationId,
        serviceUrl,
        text: `Hermes 365 Status: Gateway ${caps.gatewayReachable ? `connected (${caps.hermesVersion ?? "v0.23.1"})` : "offline"} · ${profiles.length} agents discovered · ${pending} pending approval(s).`,
      });
      return { status: 200, body: { status: "command_handled", command: "status" } };
    }
    if (lowerCmd === "/approvals" || lowerCmd === "approvals") {
      const pending = this.options.store.listPendingApprovals();
      const summary =
        pending.length === 0
          ? "No pending approvals."
          : pending.map((a) => `• [${a.riskLevel.toUpperCase()}] ${a.summary} (${a.profileSlug})`).join("\n");
      await this.options.proactiveSender.send({ conversationId, serviceUrl, text: summary });
      return { status: 200, body: { status: "command_handled", command: "approvals", count: pending.length } };
    }
    if (lowerCmd === "/projects" || lowerCmd === "projects") {
      const projs = this.options.store.listProjects();
      const summary =
        projs.length === 0
          ? "No projects registered yet. Open the Workspace tab to import existing Hermes projects."
          : projs.map((p) => `• ${p.name} (${p.slug}) — board: ${p.hermesKanbanBoard ?? "default"}`).join("\n");
      await this.options.proactiveSender.send({ conversationId, serviceUrl, text: summary });
      return { status: 200, body: { status: "command_handled", command: "projects", count: projs.length } };
    }
    if ((lowerCmd === "/pause" || lowerCmd === "/resume") && this.options.onPauseResume) {
      const act = lowerCmd === "/pause" ? "pause" : "resume";
      await this.options.onPauseResume(act);
      this.options.onEvent?.({ type: `system.${act}d`, payload: { actorOid } });
      await this.options.proactiveSender.send({
        conversationId,
        serviceUrl,
        text: act === "pause" ? "Emergency stop activated: Hermes cron/Kanban dispatch paused." : "Hermes dispatch resumed.",
      });
      return { status: 200, body: { status: "command_handled", command: act } };
    }
    if (lowerCmd === "/skills" || lowerCmd === "skills") {
      const activeProfile = profiles.find((p) => p.slug === routing.profileSlug);
      const skillList = activeProfile?.skills ?? [];
      const text =
        skillList.length === 0
          ? `No profile-specific skills listed for ${routing.profileSlug}. Invoke any installed global Hermes skill with \`/<skill-slug> <prompt>\` or open the Capabilities tab.`
          : `Skills for ${routing.profileSlug}: ${skillList.map((s) => `\`/${s}\``).join(", ")}. Invoke with \`/<skill-slug> <prompt>\`.`;
      await this.options.proactiveSender.send({ conversationId, serviceUrl, text });
      return { status: 200, body: { status: "command_handled", command: "skills", count: skillList.length } };
    }
    if (lowerCmd === "/help" || lowerCmd === "help") {
      await this.options.proactiveSender.send({
        conversationId,
        serviceUrl,
        text: "Commands: `/status`, `/approvals`, `/projects`, `/skills`, `/pause`, `/resume`, `/agent <slug> <prompt>`, `@<slug> <prompt>`, or `/<skill-slug> <prompt>`. Default routes to Chief of Staff.",
      });
      return { status: 200, body: { status: "command_handled", command: "help" } };
    }

    const sessionKey =
      existingMapping?.hermesSessionKey ??
      `h365:${boundProject?.id ?? "org"}:${conversationId}`;

    this.options.store.upsertConversationMapping({
      conversationId,
      channelId,
      tenantId: tenantId!,
      serviceUrl,
      conversationRefJson: JSON.stringify({
        conversationId,
        serviceUrl,
        channelId,
        tenantId,
      }),
      hermesSessionKey: sessionKey,
      activeProfileSlug: routing.profileSlug,
      projectId: boundProject?.id ?? null,
    });

    const attachmentNotes = (activity.attachments ?? [])
      .filter((a) => a.contentType !== "text/html" && (a.name || a.contentUrl))
      .map((a) => `[Attachment: ${sanitizeForTeams(a.name ?? "unnamed")} (${a.contentType ?? "unknown"})]`)
      .join("\n");

    const combinedPrompt = attachmentNotes
      ? `${routing.cleanedPrompt}\n\n${attachmentNotes}`
      : routing.cleanedPrompt;

    const framedPrompt = wrapUntrustedExternalContent(
      `teams:${channelId ?? conversationId}`,
      combinedPrompt
    );

    this.options.store.appendAuditEvent({
      correlationId,
      actorOid: actorOid!,
      tenantId: tenantId!,
      projectId: boundProject?.id ?? null,
      action: "teams.message.dispatch",
      target: routing.profileSlug,
      outcome: "allowed",
      metadata: { conversationId, explicitlyTargeted: routing.explicitlyTargeted },
    });

    // Acknowledge Teams immediately; dispatch run asynchronously
    const profileObj = profiles.find((p) => p.slug === routing.profileSlug) ?? {
      slug: routing.profileSlug,
      displayName: routing.profileSlug,
      sectionName: null,
      model: null,
    };

    void this.dispatchAndDeliverAsync({
      profile: profileObj,
      prompt: framedPrompt,
      sessionKey,
      idempotencyKey: activity.id ?? correlationId,
      projectId: boundProject?.id ?? null,
      conversationId,
      serviceUrl,
      correlationId,
    });

    return {
      status: 202,
      body: {
        status: "accepted",
        profileSlug: routing.profileSlug,
        correlationId,
      },
    };
  }

  private async handleApprovalAction(
    activity: TeamsActivity,
    actorOid: string,
    tenantId: string,
    correlationId: string
  ): Promise<BotActivityResponse> {
    const val = activity.value ?? {};
    const approvalId = typeof val.approvalId === "string" ? val.approvalId : "";
    const nonce = typeof val.nonce === "string" ? val.nonce : "";
    const decision = val.decision === "approved" || val.decision === "denied" ? val.decision : null;

    if (!approvalId || !nonce || !decision) {
      return { status: 400, body: { error: "Invalid approval action payload" } };
    }

    const updated = this.options.store.decideApprovalAtomic({
      id: approvalId,
      nonce,
      decision,
      decidedByOid: actorOid,
      reason: "Decided via Microsoft Teams Adaptive Card",
    });

    if (!updated) {
      this.options.store.appendAuditEvent({
        correlationId,
        actorOid,
        tenantId,
        action: "approval.decide",
        target: approvalId,
        approvalId,
        outcome: "denied",
        metadata: { reason: "invalid_nonce_or_already_decided" },
      });
      return { status: 409, body: { error: "Approval already decided, expired, or invalid nonce" } };
    }

    await this.options.hermesClient.submitApproval(updated.profileSlug, updated.runId, {
      approvalId: updated.id,
      approved: decision === "approved",
      reason: updated.decisionReason ?? undefined,
    });

    this.options.store.appendAuditEvent({
      correlationId,
      actorOid,
      tenantId,
      projectId: updated.projectId,
      action: `approval.${decision}`,
      target: updated.resourceTarget,
      approvalId: updated.id,
      outcome: "allowed",
    });

    this.options.onEvent?.({
      type: "approval.decided",
      payload: { approvalId: updated.id, status: updated.status },
    });

    // Update the original Teams Adaptive Card in-place with an immutable receipt
    const teamsRef = this.options.store.getApprovalTeamsRef(updated.id);
    if (teamsRef && this.options.proactiveSender.updateActivity) {
      await this.options.proactiveSender
        .updateActivity({
          ...teamsRef,
          card: buildApprovalDecisionReceiptCard(updated),
        })
        .catch(() => undefined);
    }

    return { status: 200, body: { status: decision, approvalId: updated.id } };
  }

  private async dispatchAndDeliverAsync(params: {
    profile: Pick<AgentProfile, "slug" | "displayName" | "sectionName" | "model">;
    prompt: string;
    sessionKey: string;
    idempotencyKey: string;
    projectId: string | null;
    conversationId: string;
    serviceUrl: string;
    correlationId: string;
  }): Promise<void> {
    try {
      const run = await this.options.hermesClient.createRun({
        profileSlug: params.profile.slug,
        prompt: params.prompt,
        projectId: params.projectId ?? undefined,
        sessionKey: params.sessionKey,
        idempotencyKey: params.idempotencyKey,
        correlationId: params.correlationId,
      });

      let accumulated = "";
      let deliveredTerminal = false;

      for await (const evt of this.options.hermesClient.streamRunEvents(
        params.profile.slug,
        run.runId
      )) {
        if (evt.type === "delta") {
          accumulated += evt.text;
        } else if (evt.type === "approval_required") {
          const nonce = generateApprovalNonce();
          const payloadHash = computeApprovalPayloadHash({
            runId: run.runId,
            profileSlug: params.profile.slug,
            actionType: evt.actionType,
            resourceTarget: evt.resourceTarget,
            summary: evt.summary,
          });
          const approval = this.options.store.createApprovalRequest({
            id: evt.approvalId || undefined,
            runId: run.runId,
            profileSlug: params.profile.slug,
            projectId: params.projectId,
            actionType: evt.actionType,
            summary: evt.summary,
            resourceTarget: evt.resourceTarget,
            riskLevel: evt.riskLevel,
            payloadHash,
            nonce,
            requestedBy: params.profile.slug,
            ttlSeconds: this.options.approvalTtlSeconds,
          });
          const sent = await this.options.proactiveSender.send({
            conversationId: params.conversationId,
            serviceUrl: params.serviceUrl,
            card: buildApprovalCard({
              approval,
              deepLinkUrl: `${this.options.publicBaseUrl}/app/approvals/${approval.id}`,
            }),
          });
          if (sent && sent.activityId) {
            this.options.store.attachTeamsCardToApproval({
              approvalId: approval.id,
              activityId: sent.activityId,
              conversationId: params.conversationId,
              serviceUrl: params.serviceUrl,
            });
          }
          this.options.onEvent?.({
            type: "approval.created",
            payload: { approvalId: approval.id, profileSlug: params.profile.slug },
          });
        } else if (evt.type === "completed") {
          deliveredTerminal = true;
          const finalText = evt.outputText || accumulated;
          await this.options.proactiveSender.send({
            conversationId: params.conversationId,
            serviceUrl: params.serviceUrl,
            card: buildAgentResponseCard({
              agent: params.profile,
              text: finalText,
              runId: run.runId,
              deepLinkUrl: `${this.options.publicBaseUrl}/app/runs/${run.runId}`,
            }),
          });
        } else if (evt.type === "failed") {
          deliveredTerminal = true;
          await this.options.proactiveSender.send({
            conversationId: params.conversationId,
            serviceUrl: params.serviceUrl,
            text: sanitizeForTeams(`Run ${run.runId} failed: ${evt.error}`),
          });
        }
      }

      if (!deliveredTerminal && accumulated.trim()) {
        await this.options.proactiveSender.send({
          conversationId: params.conversationId,
          serviceUrl: params.serviceUrl,
          card: buildAgentResponseCard({
            agent: params.profile,
            text: accumulated,
            runId: run.runId,
            deepLinkUrl: `${this.options.publicBaseUrl}/app/runs/${run.runId}`,
          }),
        });
      }
    } catch (err) {
      const reason =
        err instanceof HermesOfflineError
          ? err.message
          : `Failed to dispatch to ${params.profile.displayName}: ${err instanceof Error ? err.message : String(err)}`;
      await this.options.proactiveSender.send({
        conversationId: params.conversationId,
        serviceUrl: params.serviceUrl,
        card: buildOfflineCard(reason),
      });
    }
  }
}
