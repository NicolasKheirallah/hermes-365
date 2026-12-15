import type { SuspendedDeliveryOutcome } from "@hermes365/teams-adapter";

/**
 * Suspended-delivery pass of the periodic reconciler, extracted from index.ts
 * so the bounded-concurrency delivery loop is unit-testable. Intents whose
 * outcome is delivered/not_found/expired leave the exclusion set (generic
 * active-run removal may proceed); pending/failed intents stay excluded this
 * tick so a failed send retries next tick instead of being dropped.
 */
export interface ReconcilerDeps {
  listSuspendedIntents: () => Array<{ runId: string }>;
  deliverSuspendedOutcome: (runId: string) => Promise<SuspendedDeliveryOutcome>;
  log: (level: "info" | "warn" | "error", event: string, fields?: Record<string, unknown>) => void;
  /** Bound on simultaneous delivery attempts per tick (default 4). */
  maxConcurrentDeliveries?: number;
}

export async function reconcileSuspendedDeliveries(deps: ReconcilerDeps): Promise<Set<string>> {
  const intents = deps.listSuspendedIntents();
  const intentRunIds = new Set(intents.map((i) => i.runId));
  if (intents.length === 0) return intentRunIds;

  type Outcome = { runId: string; outcome: SuspendedDeliveryOutcome };
  const outcomes = new Array<Outcome>(intents.length);
  let next = 0;
  const errors: unknown[] = [];
  const workerCount = Math.min(Math.max(1, deps.maxConcurrentDeliveries ?? 4), intents.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (next < intents.length) {
      const index = next++;
      const intent = intents[index];
      if (!intent) break;
      try {
        outcomes[index] = { runId: intent.runId, outcome: await deps.deliverSuspendedOutcome(intent.runId) };
      } catch (err) {
        // Settle-all: record the failure but keep draining siblings so no
        // delivery is left detached when the tick rejects (see below).
        errors.push(err);
      }
    }
  });
  await Promise.all(workers);
  // Preserve the previous propagation contract (a throwing deliver fails the
  // tick), but only after every worker has settled, so sibling deliveries
  // are never detached mid-flight.
  if (errors.length > 0) {
    if (errors.length > 1) {
      deps.log("warn", "runs.suspended_delivery_errors_suppressed", { suppressed: errors.length - 1 });
    }
    throw errors[0];
  }

  // Apply outcomes in list order (deterministic logs + set transitions).
  for (const entry of outcomes) {
    if (entry.outcome === "delivered" || entry.outcome === "not_found" || entry.outcome === "expired") {
      intentRunIds.delete(entry.runId);
    } else if (entry.outcome === "failed") {
      deps.log("warn", "runs.suspended_delivery_failed", { runId: entry.runId });
    }
  }
  return intentRunIds;
}
