import { describe, expect, it } from "vitest";
import { estimateTokenCostUsd, type TokenModelAggregate } from "../services/integration/src/routes/health.js";

function row(partial: Partial<TokenModelAggregate>): TokenModelAggregate {
  return {
    model: null,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    runs: 1,
    ...partial,
  };
}

describe("estimateTokenCostUsd", () => {
  const prices = {
    "model-a": { input: 0.5, output: 1.5, cacheRead: 0.05, cacheWrite: 0.6 },
    "model-b": { input: 2, output: 4 },
  };

  it("prices per-model rows incl. cache rates defaulting to 0", () => {
    const result = estimateTokenCostUsd(prices, [
      row({ model: "model-a", inputTokens: 100_000, outputTokens: 10_000, cacheReadTokens: 20_000, runs: 3 }),
      row({ model: "model-b", inputTokens: 5_000, outputTokens: 1_000, cacheReadTokens: 9_000, runs: 2 }),
    ]);
    // a: 100*0.5 + 10*1.5 + 20*0.05 = 50+15+1 = 66; b: 5*2 + 1*4 + 9*0 = 14 → 80
    // b's 2 runs carry cache-read tokens with no cache price → disclosed, not hidden.
    expect(result).toEqual({ estimatedCostUsd: 80, unpricedRuns: 0, unpricedCacheRuns: 2 });
  });

  it("counts unpriced and model-less rows without pricing them", () => {
    const result = estimateTokenCostUsd(prices, [
      row({ model: "model-a", inputTokens: 1000, runs: 1 }),
      row({ model: "unknown-model", inputTokens: 1000, runs: 4 }),
      row({ model: null, inputTokens: 1000, runs: 2 }),
    ]);
    expect(result.estimatedCostUsd).toBe(0.5);
    expect(result.unpricedRuns).toBe(6);
  });

  it("counts priced rows with silently-zero-priced cache components", () => {
    const result = estimateTokenCostUsd(prices, [
      // model-b has no cache prices: cache tokens present → counted, priced $0
      row({ model: "model-b", inputTokens: 1000, cacheReadTokens: 500, runs: 2 }),
      // model-a prices both cache components in this fixture → not counted
      row({ model: "model-a", inputTokens: 1000, cacheReadTokens: 500, cacheWriteTokens: 10, runs: 1 }),
      // no cache tokens → not counted
      row({ model: "model-b", inputTokens: 1000, runs: 5 }),
    ]);
    expect(result.unpricedCacheRuns).toBe(2);
    expect(result.unpricedRuns).toBe(0);
  });

  it("returns null cost when no prices configured or no priced rows", () => {
    expect(estimateTokenCostUsd(undefined, [row({ model: "model-a", runs: 1 })])).toEqual({
      estimatedCostUsd: null,
      unpricedRuns: 0,
      unpricedCacheRuns: 0,
    });
    expect(estimateTokenCostUsd({}, [row({ model: "model-a", runs: 1 })])).toEqual({
      estimatedCostUsd: null,
      unpricedRuns: 0,
      unpricedCacheRuns: 0,
    });
    expect(estimateTokenCostUsd(prices, [row({ model: null, runs: 3 })])).toEqual({
      estimatedCostUsd: null,
      unpricedRuns: 3,
      unpricedCacheRuns: 0,
    });
    expect(estimateTokenCostUsd(prices, [])).toEqual({ estimatedCostUsd: null, unpricedRuns: 0, unpricedCacheRuns: 0 });
  });
});
