/**
 * Persisted measured token-usage totals (app_settings key
 * `token_usage_totals_v1`), extracted from index.ts main() so the
 * corrupt-blob contract is unit-testable (audit TEST-10).
 *
 * A corrupt blob resets to zero but is marked `partial: true` — and stays
 * marked across subsequent persists — so health/metrics surfaces never
 * relabel post-reset partial sums as fully "measured".
 */
export interface UsageTotals {
  input: number;
  output: number;
  total: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  runs: number;
  updatedAt?: string;
  /** True when the persisted blob was corrupt/shape-invalid at load (partial history). */
  partial?: boolean;
  seenRunIds: string[];
  byProfile: Record<
    string,
    {
      input: number;
      output: number;
      total: number;
      cacheRead: number;
      cacheWrite: number;
      reasoning: number;
      runs: number;
    }
  >;
}

/** Fresh zero object per load (never share seenRunIds/byProfile references). */
function zeroTotals(): Omit<UsageTotals, "partial"> {
  return {
    input: 0,
    output: 0,
    total: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    runs: 0,
    seenRunIds: [],
    byProfile: {},
  };
}

function isFiniteNumber(v: unknown): boolean {
  return typeof v === "number" && Number.isFinite(v);
}

export function loadPersistedUsageTotals(store: { getSetting(key: string): string | null }): UsageTotals {
  let raw: string | null = null;
  try {
    raw = store.getSetting("token_usage_totals_v1");
  } catch {
    return { ...zeroTotals(), partial: true };
  }
  if (!raw) return zeroTotals();
  try {
    const parsed = JSON.parse(raw) as Partial<UsageTotals> | null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ...zeroTotals(), partial: true };
    }
    // Wrong-typed numeric fields mean the blob does not match the schema we
    // write: treat as corrupt/partial rather than loading NaN "measured".
    const numericFields = [
      parsed.input,
      parsed.output,
      parsed.total,
      parsed.cacheRead,
      parsed.cacheWrite,
      parsed.reasoning,
      parsed.runs,
    ];
    if (numericFields.some((v) => v !== undefined && !isFiniteNumber(v))) {
      return { ...zeroTotals(), partial: true };
    }
    return {
      input: parsed.input ?? 0,
      output: parsed.output ?? 0,
      total: parsed.total ?? 0,
      cacheRead: parsed.cacheRead ?? 0,
      cacheWrite: parsed.cacheWrite ?? 0,
      reasoning: parsed.reasoning ?? 0,
      runs: parsed.runs ?? 0,
      updatedAt: parsed.updatedAt,
      partial: parsed.partial === true,
      seenRunIds: Array.isArray(parsed.seenRunIds) ? parsed.seenRunIds : [],
      byProfile: parsed.byProfile ?? {},
    };
  } catch {
    return { ...zeroTotals(), partial: true };
  }
}
