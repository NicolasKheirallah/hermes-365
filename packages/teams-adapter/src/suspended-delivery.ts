import { randomUUID } from "node:crypto";
import { sanitizeForTeams } from "@hermes365/auth";
import type { AgentProfile } from "@hermes365/contracts";
import type { HermesGatewayClient } from "@hermes365/hermes-client";
import type { Hermes365Store, SuspendedDeliveryIntent } from "@hermes365/persistence";
import type { ProactiveSender } from "./bot-handler.js";
import { buildAgentResponseCard } from "./cards.js";

/**
 * Suspended-delivery reconciliation extracted from TeamsBotHandler: when a
 * run stream suspends (approval/clarify wait) and the bounded poll expires,
 * a delivery intent is persisted; this module delivers the terminal outcome
 * later (periodic reconciler) with TTL/give-up bounds. Pure collaborator:
 * all side effects flow through the injected deps.
 */
export interface SuspendedDeliveryDeps {
  store: Hermes365Store;
  hermesClient: HermesGatewayClient;
  proactiveSender: ProactiveSender;
  getProfiles: () => AgentProfile[];
  publicBaseUrl: string;
  tenantId?: string;
  suspendedIntentTtlMs?: number;
  suspendedMaxDeliveryAttempts?: number;
  onEvent?: (event: { type: string; payload: Record<string, unknown> }) => void;
}

/**
 * Outcome of a suspended-delivery attempt (see deliverSuspendedOutcomeIfTerminal):
 * "delivered": terminal outcome sent, intent + tracking cleared;
 * "pending": run not terminal yet (or getRun transiently failed), intent kept;
 * "failed": terminal but proactive send failed, intent kept for a later retry;
 * "not_found": no delivery intent exists for the run (no-op).
 */
export type SuspendedDeliveryOutcome = "delivered" | "pending" | "failed" | "expired" | "not_found";

/** Caveat appended when a card falls back to pre-completion accumulated text. */
const PARTIAL_OUTPUT_NOTE =
  "(Note: the agent stream ended before a completion signal arrived, so this output may be incomplete.)";

export function withPartialNote(text: string): string {
  return text ? `${text}\n\n${PARTIAL_OUTPUT_NOTE}` : text;
}

/**
 * Audit for suspended-intent expiry/give-up. Intent rows carry no tenant,
 * so this only appends when the handler was configured with one
 * (deps.tenantId); otherwise it skips rather than fabricating tenant
 * attribution. Never throws into the delivery path.
 */
function auditSuspendedIntentDropped(
  deps: SuspendedDeliveryDeps,
  intent: SuspendedDeliveryIntent,
  action: string,
  outcome: "allowed" | "error",
  reason: string,
  attempts?: number,
): void {
  if (!deps.tenantId) return;
  try {
    deps.store.appendAuditEvent({
      correlationId: randomUUID(),
      actorOid: "system",
      tenantId: deps.tenantId,
      projectId: intent.projectId,
      action,
      target: intent.runId,
      outcome,
      metadata: { reason, profileSlug: intent.profileSlug, attempts: attempts ?? intent.deliveryAttempts },
    });
  } catch (err) {
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "teams.suspended_intent_audit_failed",
        runId: intent.runId,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
  }
}

/**
 * Delivers the terminal outcome for a run with a persisted suspended-
 * delivery intent, if Hermes now reports it terminal. Intended for the
 * periodic reconciler: one getRun per call, no-op (intent kept) while the
 * run is non-terminal or getRun transiently fails; clears intent and
 * tracking only after a successful proactive delivery. A failed send
 * keeps the intent ("failed") so a later tick can retry.
 */
export async function deliverSuspendedOutcomeIfTerminal(
  deps: SuspendedDeliveryDeps,
  runId: string,
): Promise<SuspendedDeliveryOutcome> {
  const intent = deps.store.getSuspendedDeliveryIntent(runId);
  if (!intent) return "not_found";

  // TTL guard: an intent older than the bound is dropped (and untracked) so
  // a permanently-gone run/conversation cannot leak a slot forever.
  const ttlMs = deps.suspendedIntentTtlMs ?? 7 * 24 * 60 * 60 * 1000;
  const recordedAt = intent.recordedAt ?? (intent.updatedAt || null);
  if (recordedAt) {
    const ageMs = Date.now() - Date.parse(recordedAt);
    if (Number.isFinite(ageMs) && ageMs > ttlMs) {
      deps.store.clearSuspendedDeliveryIntent(runId);
      deps.store.removeActiveRun(runId);
      auditSuspendedIntentDropped(deps, intent, "suspended_delivery.expired", "allowed", "ttl_expired");
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "teams.suspended_delivery_expired",
          runId,
          ageMs,
          attempts: intent.deliveryAttempts,
        }),
      );
      return "expired";
    }
  }

  let status: Awaited<ReturnType<HermesGatewayClient["getRun"]>>;
  try {
    status = await deps.hermesClient.getRun(intent.profileSlug, runId);
  } catch {
    return "pending";
  }
  if (status.status === "unknown") {
    // Acknowledge the lost turn so the gateway unpauses the session, then
    // deliver it as interrupted (cancelled) below. Without admission
    // identity there is nothing to resolve with, so stay pending.
    if (status.admissionId === undefined || status.executionGeneration === undefined) {
      return "pending";
    }
    try {
      await deps.hermesClient.resolveUnknownRun(
        intent.profileSlug,
        runId,
        status.admissionId,
        status.executionGeneration,
      );
    } catch {
      return "pending";
    }
    status = {
      ...status,
      status: "cancelled",
      error: status.error ?? "Gateway restarted mid-run; outcome unknown, resolved as interrupted.",
    };
  }
  if (status.status !== "completed" && status.status !== "failed" && status.status !== "cancelled") {
    return "pending";
  }

  let profile: Pick<AgentProfile, "slug" | "displayName" | "sectionName" | "model">;
  try {
    profile = deps.getProfiles().find((p) => p.slug === intent.profileSlug) ?? {
      slug: intent.profileSlug,
      displayName: intent.profileSlug,
      sectionName: null,
      model: null,
    };
  } catch {
    profile = { slug: intent.profileSlug, displayName: intent.profileSlug, sectionName: null, model: null };
  }

  try {
    if (status.status === "completed") {
      await deps.proactiveSender.send({
        conversationId: intent.conversationId,
        serviceUrl: intent.serviceUrl,
        card: buildAgentResponseCard({
          agent: profile,
          text: status.outputText || withPartialNote(intent.accumulatedText),
          runId,
          deepLinkUrl: `${deps.publicBaseUrl}/app/runs/${runId}?profile=${encodeURIComponent(intent.profileSlug)}`,
        }),
      });
    } else {
      await deps.proactiveSender.send({
        conversationId: intent.conversationId,
        serviceUrl: intent.serviceUrl,
        text: sanitizeForTeams(`Run ${runId} ${status.status}: ${status.error ?? intent.accumulatedText}`),
      });
    }
  } catch (err) {
    const attempts = deps.store.bumpSuspendedDeliveryAttempts(runId) ?? intent.deliveryAttempts + 1;
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "teams.suspended_delivery_failed",
        runId,
        attempts,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    if (attempts >= (deps.suspendedMaxDeliveryAttempts ?? 10)) {
      deps.store.clearSuspendedDeliveryIntent(runId);
      deps.store.removeActiveRun(runId);
      auditSuspendedIntentDropped(
        deps,
        intent,
        "suspended_delivery.gave_up",
        "error",
        "max_attempts_exceeded",
        attempts,
      );
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "teams.suspended_delivery_gave_up",
          runId,
          attempts,
        }),
      );
      return "expired";
    }
    return "failed";
  }

  deps.store.clearSuspendedDeliveryIntent(runId);
  deps.store.removeActiveRun(runId);
  deps.onEvent?.({
    type: "suspended.outcome_delivered",
    payload: { runId, profileSlug: intent.profileSlug, status: status.status },
  });
  return "delivered";
}
