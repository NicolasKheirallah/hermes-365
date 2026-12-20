import { sanitizeForTeams } from "@hermes365/auth";
import type { HermesGatewayClient } from "@hermes365/hermes-client";
import type { Hermes365Store } from "@hermes365/persistence";
import type { BotActivityResponse, ProactiveSender } from "./bot-handler.js";

/**
 * Small Adaptive Card actions extracted from TeamsBotHandler.handleActivity:
 * clarification replies (forwarded to the suspended Hermes run) and PR-review
 * decisions (recorded + broadcast; the review itself happens in Hermes).
 * Pure collaborators: side effects flow through the injected deps.
 */
export interface CardActionsDeps {
  store: Hermes365Store;
  hermesClient: HermesGatewayClient;
  proactiveSender: ProactiveSender;
  hasCollaboratorRole: (oid: string) => boolean;
  isOwner?: (oid: string) => boolean;
  onPauseResume?: (action: "pause" | "resume") => Promise<void>;
  onRestartGateway?: () => Promise<void>;
  onEvent?: (event: { type: string; payload: Record<string, unknown> }) => void;
}

/** h365_clarify: delivers the user's answer to the run awaiting clarification. */
export async function handleClarifyAction(
  deps: CardActionsDeps,
  params: {
    value: Record<string, unknown>;
    conversationId?: string;
    serviceUrl?: string;
    actorOid: string;
    tenantId: string;
    correlationId: string;
  },
): Promise<BotActivityResponse> {
  const { actorOid, tenantId, correlationId } = params;
  const runId = typeof params.value.runId === "string" ? params.value.runId : "";
  const profileSlug = typeof params.value.profileSlug === "string" ? params.value.profileSlug : "";
  const answer = typeof params.value.clarificationAnswer === "string" ? params.value.clarificationAnswer.trim() : "";
  if (!runId || !profileSlug || !answer) {
    return { status: 400, body: { error: "Invalid clarification payload" } };
  }
  if (!deps.hasCollaboratorRole(actorOid)) {
    deps.store.appendAuditEvent({
      correlationId,
      actorOid: actorOid,
      tenantId: tenantId,
      action: "run.clarify",
      target: `${profileSlug}:${runId}`,
      outcome: "denied",
      metadata: { reason: "insufficient_role" },
    });
    return { status: 403, body: { error: "Collaborator role required to submit clarifications" } };
  }
  try {
    await deps.hermesClient.submitClarification(profileSlug, runId, answer, {
      requestId: typeof params.value.requestId === "string" ? params.value.requestId : undefined,
      executionGeneration:
        typeof params.value.executionGeneration === "number" ? params.value.executionGeneration : undefined,
    });
  } catch (err) {
    const where =
      params.conversationId && params.serviceUrl
        ? { conversationId: params.conversationId, serviceUrl: params.serviceUrl }
        : null;
    if (where) {
      await deps.proactiveSender
        .send({
          ...where,
          text: `Could not deliver your clarification to ${profileSlug}: ${sanitizeForTeams(err instanceof Error ? err.message : String(err))}`,
        })
        .catch(() => undefined);
    }
    return { status: 200, body: { status: "clarification_failed", runId } };
  }
  deps.store.appendAuditEvent({
    correlationId,
    actorOid: actorOid,
    tenantId: tenantId,
    action: "run.clarify",
    target: `${profileSlug}:${runId}`,
    outcome: "allowed",
  });
  return { status: 200, body: { status: "clarification_submitted", runId } };
}

/** h365_pr_review: records the decision and broadcasts it (review runs in Hermes). */
export function handlePrReviewAction(
  deps: CardActionsDeps,
  params: {
    value: Record<string, unknown>;
    actorOid: string;
    tenantId: string;
    correlationId: string;
  },
): BotActivityResponse {
  const { actorOid, tenantId, correlationId } = params;
  const decision = typeof params.value.decision === "string" ? params.value.decision : "acknowledged";
  const targetRef = String(params.value.prUrl ?? params.value.projectSlug ?? params.value.target ?? "card");
  // Same collaborator gate as h365_clarify (audit SEC-3): a viewer must not be
  // able to append "allowed" review decisions to the audit trail.
  if (!deps.hasCollaboratorRole(actorOid)) {
    deps.store.appendAuditEvent({
      correlationId,
      actorOid: actorOid,
      tenantId: tenantId,
      action: "h365_pr_review",
      target: targetRef,
      outcome: "denied",
      metadata: { decision: String(decision).slice(0, 64), reason: "insufficient_role" },
    });
    return { status: 403, body: { error: "Collaborator role required to record review decisions" } };
  }
  const allowedDecisions = new Set(["approved", "changes_requested", "acknowledged", "pending"]);
  if (!allowedDecisions.has(decision)) {
    return { status: 400, body: { error: "Invalid review decision" } };
  }
  deps.store.appendAuditEvent({
    correlationId,
    actorOid: actorOid,
    tenantId: tenantId,
    action: "h365_pr_review",
    target: targetRef,
    outcome: "allowed",
    metadata: { decision },
  });
  deps.onEvent?.({
    type: "h365_pr_review",
    payload: { target: targetRef, decision, actorOid },
  });
  return { status: 200, body: { status: "card_action_recorded", action: "h365_pr_review", decision } };
}

/** h365_ops: owner-only operations action from the /status or /ops Adaptive Card. */
export async function handleSystemOpsAction(
  deps: CardActionsDeps,
  params: {
    value: Record<string, unknown>;
    conversationId?: string;
    serviceUrl?: string;
    actorOid: string;
    tenantId: string;
    correlationId: string;
  },
): Promise<BotActivityResponse> {
  const { actorOid, tenantId, correlationId } = params;
  const op = typeof params.value.op === "string" ? params.value.op : "";
  if (op !== "pause" && op !== "resume" && op !== "restart_gateway") {
    return { status: 400, body: { error: "Invalid system operation" } };
  }
  const isOwner = deps.isOwner ? deps.isOwner(actorOid) : false;
  if (!isOwner) {
    deps.store.appendAuditEvent({
      correlationId,
      actorOid,
      tenantId,
      action: `system.${op}`,
      target: "hermes-gateway",
      outcome: "denied",
      metadata: { reason: "insufficient_role", surface: "teams-card" },
    });
    return { status: 403, body: { error: "Owner role required for system operations" } };
  }
  try {
    if (op === "pause" || op === "resume") {
      if (!deps.onPauseResume) {
        return { status: 501, body: { error: "Pause/resume handler not configured" } };
      }
      await deps.onPauseResume(op);
      deps.onEvent?.({ type: `system.${op}d`, payload: { actorOid } });
    } else if (op === "restart_gateway") {
      if (!deps.onRestartGateway) {
        return { status: 501, body: { error: "Gateway restart handler not configured" } };
      }
      await deps.onRestartGateway();
      deps.onEvent?.({ type: "system.gateway_restarted", payload: { actorOid } });
    }
    deps.store.appendAuditEvent({
      correlationId,
      actorOid,
      tenantId,
      action: `system.${op}`,
      target: "hermes-gateway",
      outcome: "allowed",
      metadata: { surface: "teams-card" },
    });
    const label =
      op === "pause"
        ? "Hermes dispatch paused."
        : op === "resume"
          ? "Hermes dispatch resumed."
          : "Hermes gateway restart requested.";
    if (params.conversationId && params.serviceUrl) {
      await deps.proactiveSender
        .send({ conversationId: params.conversationId, serviceUrl: params.serviceUrl, text: label })
        .catch(() => undefined);
    }
    return { status: 200, body: { status: "ops_completed", op, message: label } };
  } catch (err) {
    return { status: 502, body: { error: err instanceof Error ? err.message : String(err) } };
  }
}
