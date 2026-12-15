import { generateApprovalNonce, sanitizeForTeams } from "@hermes365/auth";
import type { Hermes365Store } from "@hermes365/persistence";
import { buildProposalProblemCard, buildProjectProposalCard } from "./cards.js";
import type { BotActivityResponse, ProactiveSender } from "./bot-handler.js";

/**
 * Project-proposal lifecycle extracted from TeamsBotHandler: issuance
 * (single-use nonce, hash-only persistence, payload binding) and the
 * Approve/Decline card-action handling that provisions a project from a
 * verified proposal. Pure collaborator module: all side effects flow
 * through the injected deps, so the handler only forwards activities here.
 */
export interface ProposalHandlingDeps {
  store: Hermes365Store;
  proactiveSender: ProactiveSender;
  isOwner: (oid: string) => boolean;
  defaultChiefOfStaffSlug: string;
  onEvent?: (event: { type: string; payload: Record<string, unknown> }) => void;
}

/** Slug derivation shared by proposal issuance and approval provisioning. */
export function deriveProposalBaseSlug(name: string, proposalId: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 128) || `proposal-${proposalId.toLowerCase().replace(/[^a-z0-9-]+/g, "-")}`
  );
}

/**
 * Issues a project-proposal card: mints a single-use nonce, persists only
 * its SHA-256 hash (default 24h TTL), and sends the Adaptive Card whose
 * Approve/Decline actions carry the plaintext nonce. Approval verifies
 * and consumes the nonce in handleProposalDecision; re-issuing the same
 * proposal id replaces the stored hash (previously sent cards become invalid).
 */
export async function issueProjectProposalCard(
  deps: ProposalHandlingDeps,
  params: {
    proposalId: string;
    name: string;
    objectives: string;
    recommendedAgents: string[];
    conversationId: string;
    serviceUrl: string;
    ttlSeconds?: number;
  },
): Promise<{ proposalId: string; slug: string; activityId: string | null }> {
  const nonce = generateApprovalNonce();
  const slug = deriveProposalBaseSlug(sanitizeForTeams(params.name).slice(0, 200), params.proposalId);
  deps.store.createProjectProposal({
    id: params.proposalId,
    slug,
    nonce,
    ttlSeconds: params.ttlSeconds,
    name: sanitizeForTeams(params.name).slice(0, 200),
    objectives: sanitizeForTeams(params.objectives).slice(0, 4000),
    recommendedAgents: params.recommendedAgents,
    conversationId: params.conversationId,
    serviceUrl: params.serviceUrl,
  });
  let sent: { activityId: string | null } | undefined;
  try {
    sent = await deps.proactiveSender.send({
      conversationId: params.conversationId,
      serviceUrl: params.serviceUrl,
      card: buildProjectProposalCard({
        proposalId: params.proposalId,
        name: params.name,
        objectives: params.objectives,
        recommendedAgents: params.recommendedAgents,
        nonce,
      }),
    });
  } catch (err) {
    // Card never delivered: drop the recorded proposal so no orphan nonce
    // remains redeemable for a card nobody received.
    deps.store.deleteProjectProposal(params.proposalId);
    throw err;
  }
  if (sent?.activityId) {
    deps.store.attachProjectProposalActivity(params.proposalId, sent.activityId);
  }
  return {
    proposalId: params.proposalId,
    slug,
    activityId: sent?.activityId ? sent.activityId : null,
  };
}

/**
 * Best-effort in-place update of a proposal card explaining why an action
 * was rejected (nonce/payload/conflict). No-op without a stored activity
 * ref or updateActivity support; never throws into the response path.
 */
async function notifyProposalCardProblem(
  deps: ProposalHandlingDeps,
  proposalId: string,
  message: string,
): Promise<void> {
  try {
    const row = deps.store.getProjectProposal(proposalId);
    if (!row?.activityId || !row.conversationId || !row.serviceUrl) return;
    if (!deps.proactiveSender.updateActivity) return;
    await deps.proactiveSender.updateActivity({
      conversationId: row.conversationId,
      serviceUrl: row.serviceUrl,
      activityId: row.activityId,
      card: buildProposalProblemCard(message),
    });
  } catch {
    // Best-effort notice; the JSON response + audit row are authoritative.
  }
}

/**
 * Handles a h365_project_proposal / h365_proposal card action. Approval
 * (owner-only, payload-bound to the issued values, single-use nonce)
 * provisions the project idempotently; denial consumes the nonce so a
 * stale replay cannot act afterwards. Acknowledge decisions are recorded.
 */
export async function handleProposalDecision(
  deps: ProposalHandlingDeps,
  params: {
    value: Record<string, unknown>;
    actorOid: string;
    tenantId: string;
    correlationId: string;
    teamsChannelId: string | null;
    teamsTeamId: string | null;
  },
): Promise<BotActivityResponse> {
  const { value: activityValue, actorOid, tenantId, correlationId } = params;
  const decision =
    activityValue.decision === "approved" || activityValue.decision === "denied"
      ? activityValue.decision
      : "acknowledged";
  const proposalId = String(activityValue.proposalId ?? "unknown");
  if (decision === "approved") {
    if (!deps.isOwner(actorOid)) {
      deps.store.appendAuditEvent({
        correlationId,
        actorOid: actorOid,
        tenantId: tenantId,
        action: "project.provision_from_proposal",
        target: proposalId,
        outcome: "denied",
        metadata: { reason: "insufficient_role" },
      });
      return { status: 403, body: { error: "Owner role required to approve project proposals" } };
    }
    // Payload binding: the submitted name/objectives must match what was
    // issued (checked before consume so a mismatch does not burn the nonce).
    const submittedName = sanitizeForTeams(String(activityValue.name ?? activityValue.projectName ?? "")).slice(0, 200);
    const submittedObjectives = sanitizeForTeams(String(activityValue.objectives ?? "")).slice(0, 4000);
    const issuedProposal = deps.store.getProjectProposal(proposalId);
    // Stored non-empty values must match exactly (including rejecting a
    // blanked submission); only legacy null stored values skip binding.
    const payloadMismatch =
      (issuedProposal?.name != null && issuedProposal.name !== "" && submittedName !== issuedProposal.name) ||
      (issuedProposal?.objectives != null &&
        issuedProposal.objectives !== "" &&
        submittedObjectives !== issuedProposal.objectives);
    if (payloadMismatch) {
      deps.store.appendAuditEvent({
        correlationId,
        actorOid: actorOid,
        tenantId: tenantId,
        action: "project.provision_from_proposal",
        target: proposalId,
        outcome: "denied",
        metadata: { reason: "payload_mismatch", proposalId },
      });
      await notifyProposalCardProblem(
        deps,
        proposalId,
        "This proposal approval payload does not match the issued proposal. Ask the agent to re-issue the proposal.",
      );
      return {
        status: 403,
        body: {
          status: "proposal_nonce_rejected",
          error:
            "This proposal approval payload does not match the issued proposal. Ask the agent to re-issue the proposal.",
        },
      };
    }
    // Single-use nonce gate: only a card this service issued (hash
    // persisted at issuance) can provision, exactly once, within TTL.
    const approveNonce = typeof activityValue.nonce === "string" ? activityValue.nonce : "";
    const approveConsume = deps.store.consumeProjectProposal(proposalId, approveNonce);
    if (!approveConsume.ok) {
      deps.store.appendAuditEvent({
        correlationId,
        actorOid: actorOid,
        tenantId: tenantId,
        action: "project.provision_from_proposal",
        target: proposalId,
        outcome: "denied",
        metadata: { reason: `proposal_nonce_${approveConsume.reason}`, proposalId },
      });
      await notifyProposalCardProblem(
        deps,
        proposalId,
        "This proposal approval could not be verified (expired, already used, or invalid). Ask the agent to re-issue the proposal.",
      );
      return {
        status: 403,
        body: {
          status: "proposal_nonce_rejected",
          error:
            "This proposal approval could not be verified (expired, already used, or invalid). Ask the agent to re-issue the proposal.",
        },
      };
    }
    const name = submittedName;
    if (name) {
      const objectives = submittedObjectives;
      const agentsRaw = activityValue.recommendedAgents;
      const cardAgents = Array.isArray(agentsRaw)
        ? agentsRaw.map(String)
        : typeof agentsRaw === "string"
          ? agentsRaw
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
      // Stored issuance agents are authoritative when present; the
      // card's copy is only a fallback for pre-v12 rows.
      const agents =
        issuedProposal && issuedProposal.recommendedAgents.length > 0 ? issuedProposal.recommendedAgents : cardAgents;
      const chiefAgentSlug = agents.find((a) => /^[a-zA-Z0-9._-]+$/.test(a)) ?? deps.defaultChiefOfStaffSlug;
      const baseSlug = deriveProposalBaseSlug(name, proposalId);
      const existingSlugs = new Set(deps.store.listProjects().map((p) => p.slug));
      let slug = baseSlug;
      for (let n = 2; existingSlugs.has(slug) && n <= 5; n++) slug = `${baseSlug}-${n}`;
      const now = new Date().toISOString();
      let project: ReturnType<Hermes365Store["upsertProject"]>;
      try {
        project = deps.store.upsertProject({
          id: `proposal-${proposalId}`,
          slug,
          name,
          description: objectives,
          status: "active",
          priority: "medium",
          hermesProjectSlug: null,
          hermesKanbanBoard: null,
          teamsChannelId: params.teamsChannelId,
          teamsTeamId: params.teamsTeamId,
          localWorkspacePath: null,
          gitRepoPath: null,
          sharepointSiteId: null,
          plannerPlanId: null,
          approvalPolicy: "standard",
          chiefAgentSlug,
          createdAt: now,
          updatedAt: now,
        });
      } catch (err) {
        deps.store.appendAuditEvent({
          correlationId,
          actorOid: actorOid,
          tenantId: tenantId,
          action: "project.provision_from_proposal",
          target: proposalId,
          outcome: "denied",
          metadata: {
            reason: "provision_failed",
            error: err instanceof Error ? err.message.slice(0, 200) : String(err),
          },
        });
        await notifyProposalCardProblem(
          deps,
          proposalId,
          "A project with this slug or channel binding already exists. Resolve the conflict in the Hermes 365 Projects tab, then retry.",
        );
        return {
          status: 200,
          body: {
            status: "proposal_conflict",
            error:
              "A project with this slug or channel binding already exists. Resolve the conflict in the Hermes 365 Projects tab, then retry.",
          },
        };
      }
      deps.store.appendAuditEvent({
        correlationId,
        actorOid: actorOid,
        tenantId: tenantId,
        projectId: project.id,
        action: "project.provision_from_proposal",
        target: project.slug,
        outcome: "allowed",
        metadata: { proposalId, decision },
      });
      deps.onEvent?.({
        type: "h365_project_proposal",
        payload: { target: project.slug, decision, actorOid, projectId: project.id },
      });
      return { status: 200, body: { status: "project_provisioned", projectId: project.id, slug: project.slug } };
    }
  }
  if (decision === "denied") {
    // Declining is also a terminal card action: consume the nonce so a
    // stale Decline/Approve replay cannot act on this proposal again.
    const denyNonce = typeof activityValue.nonce === "string" ? activityValue.nonce : "";
    const denyConsume = deps.store.consumeProjectProposal(proposalId, denyNonce);
    if (!denyConsume.ok) {
      deps.store.appendAuditEvent({
        correlationId,
        actorOid: actorOid,
        tenantId: tenantId,
        action: "h365_project_proposal",
        target: proposalId,
        outcome: "denied",
        metadata: { reason: `proposal_nonce_${denyConsume.reason}`, proposalId, decision },
      });
      await notifyProposalCardProblem(
        deps,
        proposalId,
        "This proposal action could not be verified (expired, already used, or invalid). Ask the agent to re-issue the proposal.",
      );
      return {
        status: 403,
        body: {
          status: "proposal_nonce_rejected",
          error:
            "This proposal action could not be verified (expired, already used, or invalid). Ask the agent to re-issue the proposal.",
        },
      };
    }
  }
  deps.store.appendAuditEvent({
    correlationId,
    actorOid: actorOid,
    tenantId: tenantId,
    action: "h365_project_proposal",
    target: proposalId,
    outcome: "allowed",
    metadata: { decision },
  });
  return { status: 200, body: { status: "card_action_recorded", action: "h365_project_proposal", decision } };
}
