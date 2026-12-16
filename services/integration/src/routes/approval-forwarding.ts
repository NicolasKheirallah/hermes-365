import { randomUUID } from "node:crypto";
import { HermesApiError, type HermesGatewayClient } from "@hermes365/hermes-client";
import type { Hermes365Store } from "@hermes365/persistence";
import { buildApprovalDecisionReceiptCard, type ProactiveSender } from "@hermes365/teams-adapter";

/**
 * Approval-decision forwarding extracted from routes/context.ts: the single
 * path that forwards a persisted decision to Hermes (web, Teams bot and
 * diagnostics surfaces all funnel through here), maintains the Teams card
 * receipt, dead-letters after bounded attempts, and runs the outbox retry
 * timer for decisions whose first forward failed. Pure collaborator:
 * createApiContext wires it with the shared deps.
 */
export interface ApprovalForwardingDeps {
  store: Hermes365Store;
  hermesClient: HermesGatewayClient;
  proactiveSender: ProactiveSender;
  allowedTenantId: string;
  log: (level: "info" | "warn" | "error", event: string, fields?: Record<string, unknown>) => void;
  /** Starts the 30s outbox retry timer (+1s startup sweep) when true. */
  enableRetry?: boolean;
}

export interface ApprovalForwarding {
  updateApprovalCard: (updated: { id: string }) => Promise<void>;
  forwardApprovalDecision: (
    updated: { id: string; profileSlug: string; runId: string; projectId?: string | null },
    decision: "approved" | "denied",
    reason?: string,
  ) => Promise<boolean>;
}

export function createApprovalForwarding(deps: ApprovalForwardingDeps): ApprovalForwarding {
  const updateApprovalCard = async (updated: { id: string }): Promise<void> => {
    const teamsRef = deps.store.getApprovalTeamsRef(updated.id);
    if (teamsRef && deps.proactiveSender.updateActivity) {
      const full = deps.store.getApprovalRequest(updated.id);
      if (!full) return;
      await deps.proactiveSender
        .updateActivity({ ...teamsRef, card: buildApprovalDecisionReceiptCard(full) })
        .catch((err: unknown) => {
          deps.log("warn", "approval.card_update_failed", {
            approvalId: updated.id,
            error: err instanceof Error ? err.message : String(err),
          });
        });
    }
  };

  // In-flight guard shared by the immediate decide path and the retry
  // worker: without it, a slow immediate forward (idempotent retries inside
  // submitApproval, up to ~45s) overlaps a worker tick and both paths burn
  // attempts/backoff against the dead-letter bound at 2x rate.
  const forwardingInFlight = new Set<string>();

  // Forward a persisted decision to Hermes; on failure the row stays in the
  // outbox (forwarding_status=pending) for the retry worker below.
  const forwardApprovalDecision: ApprovalForwarding["forwardApprovalDecision"] = async (updated, decision, reason) => {
    if (forwardingInFlight.has(updated.id)) return false;
    forwardingInFlight.add(updated.id);
    try {
      // Forward with the gateway identity captured at request time; the
      // client resolves any missing generation/request_id from the run's
      // pending_controls projection before shaping the payload.
      const full = deps.store.getApprovalRequest(updated.id);
      await deps.hermesClient.submitApproval(updated.profileSlug, updated.runId, {
        approvalId: updated.id,
        approved: decision === "approved",
        choice: full?.decisionChoice ?? undefined,
        requestId: full?.gatewayRequestId ?? undefined,
        executionGeneration: full?.executionGeneration ?? undefined,
        reason,
      });
      deps.store.markApprovalForwarded(updated.id);
      return true;
    } catch (err) {
      // Legacy-mode ambiguity: a retry after a lost ack returns
      // 409 approval_not_pending even though the command may have run.
      // The prompt is gone upstream either way, so dead-letter now with
      // a precise audit reason instead of burning the backoff budget.
      if (err instanceof HermesApiError && err.statusCode === 409) {
        const dead = deps.store.deadLetterApproval(updated.id);
        deps.store.appendAuditEvent({
          correlationId: randomUUID(),
          actorOid: "system",
          tenantId: deps.allowedTenantId,
          projectId: updated.projectId ?? undefined,
          action: "approval.forward_dead_letter",
          target: updated.id,
          approvalId: updated.id,
          outcome: "error",
          metadata: { reason: "approval_not_pending", attempts: dead?.forwardAttempts ?? null },
        });
        deps.log("error", "approval.forward_dead_letter", {
          approvalId: updated.id,
          runId: updated.runId,
          reason: "approval_not_pending",
        });
        return false;
      }
      const after = deps.store.recordApprovalForwardAttempt(updated.id);
      if (after?.forwardingStatus === "dead") {
        deps.store.appendAuditEvent({
          correlationId: randomUUID(),
          actorOid: "system",
          tenantId: deps.allowedTenantId,
          projectId: updated.projectId ?? undefined,
          action: "approval.forward_dead_letter",
          target: updated.id,
          approvalId: updated.id,
          outcome: "error",
          metadata: { attempts: after.forwardAttempts, decidedByOid: after.decidedByOid },
        });
        deps.log("error", "approval.forward_dead_letter", { approvalId: updated.id, attempts: after.forwardAttempts });
      }
      deps.log("error", "approval.forward_failed", {
        approvalId: updated.id,
        runId: updated.runId,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    } finally {
      forwardingInFlight.delete(updated.id);
    }
  };

  let forwardRetryInFlight = false;
  const retryUnforwardedApprovals = async (): Promise<void> => {
    if (forwardRetryInFlight) return;
    forwardRetryInFlight = true;
    try {
      for (const pending of deps.store.listUnforwardedDecisions()) {
        const decision = pending.status === "approved" ? "approved" : "denied";
        const forwarded = await forwardApprovalDecision(pending, decision, pending.decisionReason ?? undefined);
        if (forwarded) {
          deps.store.appendAuditEvent({
            correlationId: randomUUID(),
            actorOid: "system",
            tenantId: deps.allowedTenantId,
            projectId: pending.projectId,
            action: `approval.${decision}.forwarded_retry`,
            target: pending.resourceTarget,
            approvalId: pending.id,
            outcome: "allowed",
            metadata: { decidedByOid: pending.decidedByOid, forwardedBy: "outbox-retry" },
          });
          await updateApprovalCard(pending);
        }
      }
    } finally {
      forwardRetryInFlight = false;
    }
  };

  if (deps.enableRetry) {
    const retryTimer = setInterval(() => {
      retryUnforwardedApprovals().catch((err: unknown) => {
        deps.log("error", "approval.forward_retry_failed", {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }, 30_000);
    retryTimer.unref?.();
    setTimeout(() => {
      retryUnforwardedApprovals().catch(() => undefined);
    }, 1_000).unref?.();
  }

  return { updateApprovalCard, forwardApprovalDecision };
}
