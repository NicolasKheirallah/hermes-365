import type { VerifiedPrincipal } from "@hermes365/auth";
import { SERVICE_VERSION, type AgentProfile, type HealthDetailed } from "@hermes365/contracts";
import type { HermesGatewayClient } from "@hermes365/hermes-client";
import type { Hermes365Store } from "@hermes365/persistence";
import type { TokenPrices } from "../config.js";
import type { TunnelProvider } from "../tunnel.js";

/**
 * Detailed-health reporting extracted from routes/context.ts: DB integrity
 * caching/refresh, the persisted token-usage reader (single reader shared by
 * health + metrics), and the HealthDetailed builder. Pure collaborator:
 * createApiContext wires it with the shared deps.
 */

export interface PersistedTokenUsage {
  /** True when totals history is partial (corrupt blob reset; audit TEST-10). */
  partial?: boolean;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  runsObserved: number;
  observedAt: string;
  byProfile?: Record<
    string,
    {
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      reasoningTokens: number;
      runs: number;
    }
  >;
}

/** Reads the persisted token-usage totals (single reader for health + metrics). */
export function readPersistedTokenUsage(store: {
  getSetting(key: string): string | null;
}): (PersistedTokenUsage & { observedAt: string }) | null {
  try {
    const raw = store.getSetting("token_usage_totals_v1");
    if (!raw) return null;
    const totals = JSON.parse(raw) as {
      input?: number;
      output?: number;
      total?: number;
      cacheRead?: number;
      cacheWrite?: number;
      reasoning?: number;
      runs?: number;
      updatedAt?: string;
      partial?: boolean;
      byProfile?: Record<
        string,
        {
          input?: number;
          output?: number;
          total?: number;
          cacheRead?: number;
          cacheWrite?: number;
          reasoning?: number;
          runs?: number;
        }
      >;
    };
    if ((totals.runs ?? 0) <= 0) return null;
    return {
      partial: totals.partial === true,
      inputTokens: totals.input ?? 0,
      outputTokens: totals.output ?? 0,
      totalTokens: totals.total ?? 0,
      cacheReadTokens: totals.cacheRead ?? 0,
      cacheWriteTokens: totals.cacheWrite ?? 0,
      reasoningTokens: totals.reasoning ?? 0,
      runsObserved: totals.runs ?? 0,
      observedAt: totals.updatedAt ?? new Date().toISOString(),
      byProfile: totals.byProfile
        ? Object.fromEntries(
            Object.entries(totals.byProfile).map(([slug, v]) => [
              slug,
              {
                inputTokens: v.input ?? 0,
                outputTokens: v.output ?? 0,
                totalTokens: v.total ?? 0,
                cacheReadTokens: v.cacheRead ?? 0,
                cacheWriteTokens: v.cacheWrite ?? 0,
                reasoningTokens: v.reasoning ?? 0,
                runs: v.runs ?? 0,
              },
            ]),
          )
        : undefined,
    };
  } catch {
    return null;
  }
}

export interface TokenModelAggregate {
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  runs: number;
}

/**
 * Estimated USD cost from per-model ledger aggregates × operator prices
 * ($/1K tokens). Rows whose model is null (pre-capture) or absent from the
 * price table count as unpriced — never silently zero-priced. Returns null
 * cost when no priced rows exist (provenance "unavailable" at the surface).
 */
export function estimateTokenCostUsd(
  prices: TokenPrices | undefined,
  rows: TokenModelAggregate[],
): { estimatedCostUsd: number | null; unpricedRuns: number; unpricedCacheRuns: number } {
  if (!prices || Object.keys(prices).length === 0)
    return { estimatedCostUsd: null, unpricedRuns: 0, unpricedCacheRuns: 0 };
  let total = 0;
  let pricedRuns = 0;
  let unpricedRuns = 0;
  let unpricedCacheRuns = 0;
  for (const row of rows) {
    const price = row.model ? prices[row.model] : undefined;
    if (!price) {
      unpricedRuns += row.runs;
      continue;
    }
    pricedRuns += row.runs;
    // Cache components without an operator price silently price at $0 —
    // count those runs so the estimate's coverage is honestly disclosed.
    if (
      (row.cacheReadTokens > 0 && price.cacheRead === undefined) ||
      (row.cacheWriteTokens > 0 && price.cacheWrite === undefined)
    ) {
      unpricedCacheRuns += row.runs;
    }
    total +=
      (row.inputTokens / 1000) * price.input +
      (row.outputTokens / 1000) * price.output +
      (row.cacheReadTokens / 1000) * (price.cacheRead ?? 0) +
      (row.cacheWriteTokens / 1000) * (price.cacheWrite ?? 0);
  }
  return {
    estimatedCostUsd: pricedRuns > 0 ? Math.round(total * 10000) / 10000 : null,
    unpricedRuns,
    unpricedCacheRuns,
  };
}

export interface DbIntegrityStatus {
  ok: boolean;
  issueCount: number;
  checkedAt: string;
  error?: string;
}

export interface HealthReport {
  dbIntegrity: DbIntegrityStatus;
  refreshDbIntegrityIfStale: () => void;
  buildDetailedHealth: (principal?: { oid: string; role: VerifiedPrincipal["role"] }) => Promise<HealthDetailed>;
}

export function createHealthReport(deps: {
  store: Hermes365Store;
  hermesClient: HermesGatewayClient;
  tunnelProvider: TunnelProvider;
  getProfiles: () => AgentProfile[];
  /** Operator price table ($/1K tokens by model) for estimated cost; absent = cost unavailable. */
  tokenPrices?: TokenPrices;
}): HealthReport {
  // Integrity is checked at startup (post-migration) and surfaced in
  // health/readyz: fail-visible, not fail-closed (local-first posture). The
  // cached result is refreshed during health builds once it is older than
  // 5 minutes, so runtime corruption surfaces without a restart.
  const computeDbIntegrity = (): DbIntegrityStatus => {
    const checkedAt = new Date().toISOString();
    try {
      const issues = deps.store.integrityCheck();
      return { ok: issues.length === 0, issueCount: issues.length, checkedAt };
    } catch (err) {
      return {
        ok: false,
        issueCount: 0,
        checkedAt,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  };
  const dbIntegrity: DbIntegrityStatus = computeDbIntegrity();
  const refreshDbIntegrityIfStale = (): void => {
    if (Date.now() - Date.parse(dbIntegrity.checkedAt) < 5 * 60 * 1000) return;
    const fresh = computeDbIntegrity();
    dbIntegrity.ok = fresh.ok;
    dbIntegrity.issueCount = fresh.issueCount;
    dbIntegrity.checkedAt = fresh.checkedAt;
    if (fresh.error !== undefined) {
      dbIntegrity.error = fresh.error;
    } else {
      delete dbIntegrity.error;
    }
  };

  // Ledger aggregates (per-project attribution + estimated cost) are two
  // GROUP BY scans over the token ledger; health is polled constantly, so
  // cache them for a short TTL (10s) — staleness bounded and harmless for
  // cost display, while per-build totals still read fresh above.
  const computeTokenAggregates = () => {
    let byProject:
      | Record<
          string,
          {
            inputTokens: number;
            outputTokens: number;
            totalTokens: number;
            cacheReadTokens: number;
            cacheWriteTokens: number;
            reasoningTokens: number;
            runs: number;
          }
        >
      | undefined;
    try {
      const rows = deps.store.tokenUsageByProject();
      if (rows.length > 0) {
        byProject = Object.fromEntries(
          rows.map((r) => [
            r.projectId ?? "(unattributed)",
            {
              inputTokens: r.inputTokens,
              outputTokens: r.outputTokens,
              totalTokens: r.totalTokens,
              cacheReadTokens: r.cacheReadTokens,
              cacheWriteTokens: r.cacheWriteTokens,
              reasoningTokens: r.reasoningTokens,
              runs: r.runs,
            },
          ]),
        );
      }
    } catch {
      byProject = undefined;
    }
    let estimatedCost: { estimatedCostUsd: number | null; unpricedRuns: number; unpricedCacheRuns: number };
    try {
      estimatedCost = estimateTokenCostUsd(deps.tokenPrices, deps.store.tokenUsageByModel());
    } catch {
      estimatedCost = { estimatedCostUsd: null, unpricedRuns: 0, unpricedCacheRuns: 0 };
    }
    return { byProject, estimatedCost };
  };
  type TokenAggregates = ReturnType<typeof computeTokenAggregates>;
  let aggregatesCache: { at: number; value: TokenAggregates } | null = null;
  const getTokenAggregates = (): TokenAggregates => {
    const t = Date.now();
    if (!aggregatesCache || t - aggregatesCache.at >= 10_000) {
      aggregatesCache = { at: t, value: computeTokenAggregates() };
    }
    return aggregatesCache.value;
  };

  const buildDetailedHealth: HealthReport["buildDetailedHealth"] = async (principal) => {
    refreshDbIntegrityIfStale();
    const now = new Date().toISOString();
    const [hermes, tunnel] = await Promise.all([
      deps.hermesClient.probeCapabilities(),
      deps.tunnelProvider.probeStatus(),
    ]);
    const agents = deps.getProfiles();
    const pendingApprovals = deps.store.listPendingApprovals();

    const status: HealthDetailed["status"] = !hermes.gatewayReachable
      ? "offline"
      : !dbIntegrity.ok || (tunnel.provider !== "none" && !tunnel.connected)
        ? "degraded"
        : "healthy";

    return {
      status,
      serviceVersion: SERVICE_VERSION,
      hermes,
      tunnel,
      discoveredAgentsCount: {
        value: agents.length,
        unit: "profiles",
        provenance: "measured",
        observedAt: now,
      },
      pendingApprovalsCount: {
        value: pendingApprovals.length,
        unit: "approvals",
        provenance: "measured",
        observedAt: now,
      },
      activeRunsCount: {
        value: deps.store.listActiveRuns().filter((r) => r.status !== "pending").length,
        unit: "runs",
        provenance: "measured",
        observedAt: now,
      },
      checkedAt: now,
      dbIntegrity,
      tokenUsage: (() => {
        const totals = readPersistedTokenUsage(deps.store);
        // Per-project attribution comes from the durable per-run ledger
        // (migration v13); rows recorded before a run's project was known
        // (or for untracked runs) group under "(unattributed)".
        // Per-project attribution + estimated dollar cost (TTL-cached
        // aggregates; see getTokenAggregates). Provenance is "estimated"
        // for cost (AGENTS.md honesty rule); counts stay "measured".
        const { byProject, estimatedCost } = getTokenAggregates();
        // Per-model attribution from the same ledger rows the cost estimate
        // consumes (audit PROD-3): surfaced so "which model burned tokens?"
        // is answerable without raw API calls. Null model groups as
        // "(unknown model)" — never guessed.
        const byModel = (():
          | Record<
              string,
              {
                inputTokens: number;
                outputTokens: number;
                totalTokens: number;
                cacheReadTokens: number;
                cacheWriteTokens: number;
                reasoningTokens: number;
                runs: number;
              }
            >
          | undefined => {
          try {
            const rows = deps.store.tokenUsageByModel();
            if (rows.length === 0) return undefined;
            return Object.fromEntries(
              rows.map((r) => [
                r.model ?? "(unknown model)",
                {
                  inputTokens: r.inputTokens,
                  outputTokens: r.outputTokens,
                  totalTokens: r.totalTokens,
                  cacheReadTokens: r.cacheReadTokens,
                  cacheWriteTokens: r.cacheWriteTokens,
                  reasoningTokens: r.reasoningTokens,
                  runs: r.runs,
                },
              ]),
            );
          } catch {
            return undefined;
          }
        })();
        const costFields = {
          estimatedCostUsd: estimatedCost.estimatedCostUsd,
          costProvenance: (estimatedCost.estimatedCostUsd !== null ? "estimated" : "unavailable") as
            | "estimated"
            | "unavailable",
          unpricedRuns: estimatedCost.unpricedRuns,
          unpricedCacheRuns: estimatedCost.unpricedCacheRuns,
        };
        if (totals) {
          // Partial history (corrupt totals blob reset, audit TEST-10) must
          // never surface as fully "measured": counts cover only runs since
          // the reset. Numbers stay in the payload; provenance says so.
          return {
            ...totals,
            ...(byProject ? { byProject } : {}),
            ...(byModel ? { byModel } : {}),
            ...costFields,
            provenance: totals.partial ? ("unavailable" as const) : ("measured" as const),
            note: totals.partial
              ? "Token totals are partial: the persisted totals blob was corrupt and reset, so counts cover only runs recorded since the reset. Per-run ledger attribution remains complete."
              : "Measured from Hermes run-completion payloads across web, Teams bot, and discussion streams; persisted in the local database.",
          };
        }
        return {
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          runsObserved: 0,
          ...(byProject ? { byProject } : {}),
          ...(byModel ? { byModel } : {}),
          ...costFields,
          provenance: "unavailable" as const,
          observedAt: now,
          note: "No run-completion payloads with token usage have been observed yet on this deployment.",
        };
      })(),
      ...(principal ? { principal } : {}),
    };
  };

  return { dbIntegrity, refreshDbIntegrityIfStale, buildDetailedHealth };
}
