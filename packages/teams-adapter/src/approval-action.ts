import { computeApprovalPayloadHash } from "@hermes365/auth";
import type { HermesGatewayClient } from "@hermes365/hermes-client";
import type { Hermes365Store } from "@hermes365/persistence";
import type { ProactiveSender } from "./bot-handler.js";
import { buildApprovalDecisionReceiptCard } from "./cards.js";

/**
 * Teams Adaptive Card approval decisions extracted from TeamsBotHandler:
 * owner gate, payload-hash-bound atomic decide (single-use nonce), forward
 * to Hermes, audit + event, and the in-place receipt-card update.
 *
 * Forwarding/receipt updates delegate to host-injected callbacks when
 * present (production wiring passes the integration service's shared
 * approval-forwarding path (outbox, bounded attempts, dead-letter audit);
 * the inline submit/update remains as the standalone fallback so the
 * handler stays usable without a host.
 */
export interface ApprovalActionDeps {
  store: Hermes365Store;
  hermesClient: HermesGatewayClient;
  proactiveSender: ProactiveSender;
  isOwner: (oid: string) => boolean;
  forwardApprovalDecision?: (
    updated: { id: string; profileSlug: string; runId: string; projectId?: string | null },
    decision: "approved" | "denied",
    reason?: string,
  ) => Promise<boolean>;
  updateApprovalCard?: (updated: { id: string }) => Promise<void>;
  onEvent?: (event: { type: string; payload: Record<string, unknown> }) => void;
}

export async function handleApprovalAction(
  deps: ApprovalActionDeps,
  params: {
    value: Record<string, unknown> | undefined;
    actorOid: string;
    tenantId: string;
    correlationId: string;
  },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const { actorOid, tenantId, correlationId } = params;
  const val = params.value ?? {};
  const approvalId = typeof val.approvalId === "string" ? val.approvalId : "";
  const nonce = typeof val.nonce === "string" ? val.nonce : "";
  const decision = val.decision === "approved" || val.decision === "denied" ? val.decision : null;
  const rawChoice = typeof val.choice === "string" ? val.choice : undefined;
  const choice =
    rawChoice === "once" || rawChoice === "session" || rawChoice === "always" || rawChoice === "deny"
      ? rawChoice
      : undefined;
  if (rawChoice !== undefined && choice === undefined) {
    return { status: 400, body: { error: "Invalid approval choice" } };
  }
  if (choice !== undefined && decision && (decision === "denied") !== (choice === "deny")) {
    return { status: 400, body: { error: "Approval choice disagrees with decision" } };
  }
  if (decision && !deps.isOwner(actorOid)) {
    deps.store.appendAuditEvent({
      correlationId,
      actorOid,
      tenantId,
      action: "approval.decide",
      target: approvalId || "unknown",
      approvalId: approvalId || undefined,
      outcome: "denied",
      metadata: { reason: "insufficient_role" },
    });
    return { status: 403, body: { error: "Owner role required to decide approvals" } };
  }

  if (!approvalId || !nonce || !decision) {
    return { status: 400, body: { error: "Invalid approval action payload" } };
  }

  const existing = deps.store.getApprovalRequest(approvalId);
  const expectedPayloadHash = existing
    ? computeApprovalPayloadHash({
        runId: existing.runId,
        profileSlug: existing.profileSlug,
        actionType: existing.actionType,
        resourceTarget: existing.resourceTarget,
        summary: existing.summary,
      })
    : undefined;
  const updated = deps.store.decideApprovalAtomic({
    id: approvalId,
    nonce,
    decision,
    decidedByOid: actorOid,
    reason: "Decided via Microsoft Teams Adaptive Card",
    expectedPayloadHash,
    choice,
  });

  if (!updated) {
    deps.store.appendAuditEvent({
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

  let forwarded: boolean;
  if (deps.forwardApprovalDecision) {
    try {
      forwarded = await deps.forwardApprovalDecision(updated, decision, updated.decisionReason ?? undefined);
    } catch (err) {
      // Defensive: the decision is already persisted, so a throwing custom
      // callback must degrade to the outbox path, never fail the card action.
      forwarded = false;
      deps.store.recordApprovalForwardAttempt(updated.id);
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "approval.forward_failed",
          approvalId: updated.id,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  } else {
    forwarded = true;
    try {
      await deps.hermesClient.submitApproval(updated.profileSlug, updated.runId, {
        approvalId: updated.id,
        approved: decision === "approved",
        choice: updated.decisionChoice ?? undefined,
        requestId: updated.gatewayRequestId ?? undefined,
        executionGeneration: updated.executionGeneration ?? undefined,
        reason: updated.decisionReason ?? undefined,
      });
      deps.store.markApprovalForwarded(updated.id);
    } catch (err) {
      forwarded = false;
      deps.store.recordApprovalForwardAttempt(updated.id);
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "approval.forward_failed",
          approvalId: updated.id,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  deps.store.appendAuditEvent({
    correlationId,
    actorOid,
    tenantId,
    projectId: updated.projectId,
    action: `approval.${decision}`,
    target: updated.resourceTarget,
    approvalId: updated.id,
    outcome: "allowed",
    metadata: { forwarded },
  });

  deps.onEvent?.({
    type: "approval.decided",
    payload: { approvalId: updated.id, status: updated.status, forwarded },
  });

  // Update the original Teams Adaptive Card in-place with an immutable receipt
  if (deps.updateApprovalCard) {
    await deps.updateApprovalCard(updated).catch(() => undefined);
  } else {
    const teamsRef = deps.store.getApprovalTeamsRef(updated.id);
    if (teamsRef && deps.proactiveSender.updateActivity) {
      await deps.proactiveSender
        .updateActivity({
          ...teamsRef,
          card: buildApprovalDecisionReceiptCard(updated),
        })
        .catch((err: unknown) => {
          console.warn(
            JSON.stringify({
              level: "warn",
              event: "approval.card_update_failed",
              approvalId: updated.id,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        });
    }
  }

  return {
    status: 200,
    body: { status: decision, approvalId: updated.id, ...(forwarded ? {} : { forwardingPending: true }) },
  };
}
