import type { VerifiedPrincipal } from "@hermes365/auth";
import type { AgentProfile, HealthDetailed } from "@hermes365/contracts";
import type { HermesGatewayClient } from "@hermes365/hermes-client";
import type { Hermes365Store } from "@hermes365/persistence";
import type { TunnelProvider } from "../tunnel.js";

/**
 * Detailed-health reporting extracted from routes/context.ts: DB integrity
 * caching/refresh, the persisted token-usage reader (single reader shared by
 * health + metrics), and the HealthDetailed builder. Pure collaborator:
 * createApiContext wires it with the shared deps.
 */
const SERVICE_VERSION = "0.1.0";

export interface PersistedTokenUsage {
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
        const byProject = (() => {
          try {
            const rows = deps.store.tokenUsageByProject();
            if (rows.length === 0) return undefined;
            return Object.fromEntries(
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
          } catch {
            return undefined;
          }
        })();
        if (totals) {
          return {
            ...totals,
            ...(byProject ? { byProject } : {}),
            provenance: "measured" as const,
            note: "Measured from Hermes run-completion payloads across web, Teams bot, and discussion streams; persisted in the local database.",
          };
        }
        return {
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          runsObserved: 0,
          ...(byProject ? { byProject } : {}),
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
