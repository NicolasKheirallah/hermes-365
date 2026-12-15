import { describe, expect, it, vi } from "vitest";
import { KanbanChangeWatcher, kanbanStatsFingerprint } from "@hermes365/project-management";

const stats = (done: number, todo: number) => ({
  by_status: { done, todo },
  by_assignee: { "chief-of-staff": { done } },
  now: "2026-12-15T00:00:00Z",
  oldest_ready_age_seconds: 42,
});

describe("kanbanStatsFingerprint", () => {
  it("ignores volatile fields (now/ages) and key order", () => {
    const a = kanbanStatsFingerprint(stats(1, 2));
    const b = kanbanStatsFingerprint({
      oldest_ready_age_seconds: 99,
      now: "2026-12-15T01:00:00Z",
      by_assignee: { "chief-of-staff": { done: 1 } },
      by_status: { todo: 2, done: 1 },
    });
    expect(b).toBe(a);
  });

  it("changes when counts change", () => {
    expect(kanbanStatsFingerprint(stats(1, 2))).not.toBe(kanbanStatsFingerprint(stats(2, 2)));
  });
});

describe("KanbanChangeWatcher", () => {
  it("baselines silently, emits once per real change, and tolerates fetch failures", async () => {
    const snapshots = [stats(1, 2), stats(1, 2), stats(2, 1)];
    let call = 0;
    const events: string[] = [];
    const watcher = new KanbanChangeWatcher({
      boards: () => ["default"],
      fetchStats: async () => {
        call += 1;
        if (call === 2) throw new Error("transient CLI failure");
        return snapshots[Math.min(call - 1, snapshots.length - 1)];
      },
      onChange: (e) => events.push(e.boardSlug),
    });
    expect(await watcher.pollOnce()).toEqual([]); // baseline
    expect(await watcher.pollOnce()).toEqual([]); // transient failure: no emit, fingerprint kept
    expect(await watcher.pollOnce()).toEqual(["default"]); // real change
    expect(events).toEqual(["default"]);
    expect(await watcher.pollOnce()).toEqual([]); // steady state again
  });

  it("reports a failure streak once at 3 consecutive failures, then resets on success", async () => {
    let failing = true;
    const errors: Array<{ board: string; failures: number }> = [];
    const watcher = new KanbanChangeWatcher({
      boards: () => ["default"],
      fetchStats: async () => {
        if (failing) throw new Error("cli down");
        return stats(1, 1);
      },
      onChange: () => undefined,
      onError: (boardSlug, consecutiveFailures) => errors.push({ board: boardSlug, failures: consecutiveFailures }),
    });
    await watcher.pollOnce();
    await watcher.pollOnce();
    expect(errors).toEqual([]);
    await watcher.pollOnce();
    expect(errors).toEqual([{ board: "default", failures: 3 }]);
    await watcher.pollOnce(); // 4th failure: no repeat within the streak
    expect(errors).toHaveLength(1);
    failing = false;
    await watcher.pollOnce(); // success resets the streak
    failing = true;
    await watcher.pollOnce();
    await watcher.pollOnce();
    await watcher.pollOnce();
    expect(errors).toEqual([
      { board: "default", failures: 3 },
      { board: "default", failures: 3 },
    ]);
  });

  it("fetches boards with bounded concurrency and preserves change order", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    let generation = 0;
    const changedOrder: string[] = [];
    const watcher = new KanbanChangeWatcher({
      boards: () => ["b1", "b2", "b3", "b4", "b5", "b6"],
      maxConcurrentFetches: 2,
      fetchStats: async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        return stats(generation, 0);
      },
      onChange: (e) => changedOrder.push(e.boardSlug),
    });
    await watcher.pollOnce(); // baseline all boards
    generation = 1;
    const changed = await watcher.pollOnce();
    expect(maxInFlight).toBeLessThanOrEqual(2);
    expect(changed).toEqual(["b1", "b2", "b3", "b4", "b5", "b6"]);
    expect(changedOrder).toEqual(changed);
  });

  it("watch hint triggers a single-board poll that emits on real change", async () => {
    vi.useFakeTimers();
    try {
      let generation = 0;
      const hints = new Map<string, () => void>();
      const events: string[] = [];
      const fetches: string[] = [];
      const watcher = new KanbanChangeWatcher({
        boards: () => ["default", "other"],
        fetchStats: async (slug) => {
          fetches.push(slug);
          return stats(generation, 0);
        },
        onChange: (e) => events.push(e.boardSlug),
        watchBoard: (slug, onActivity) => {
          hints.set(slug, onActivity);
          return () => undefined;
        },
      });
      await watcher.pollOnce(); // baselines both boards + spawns watches
      expect(hints.has("default")).toBe(true);
      expect(hints.has("other")).toBe(true);
      generation = 1;
      hints.get("default")?.();
      await vi.advanceTimersByTimeAsync(300); // 250ms debounce + single-board poll
      expect(events).toEqual(["default"]);
      watcher.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("caps native watches at maxWatchBoards while polling covers every board", async () => {
    const spawned: string[] = [];
    const skipped: Array<[string, number]> = [];
    const fetched: string[] = [];
    const watcher = new KanbanChangeWatcher({
      boards: () => ["default", "b1", "b2"],
      fetchStats: async (slug) => {
        fetched.push(slug);
        return stats(1, 0);
      },
      onChange: () => undefined,
      watchBoard: (slug) => {
        spawned.push(slug);
        return () => undefined;
      },
      maxWatchBoards: 1,
      onWatchSkipped: (slug, cap) => skipped.push([slug, cap]),
    });
    await watcher.pollOnce();
    expect(spawned).toEqual(["default"]);
    expect(skipped).toEqual([
      ["b1", 1],
      ["b2", 1],
    ]);
    // Scheduled polling still covers capped boards (slower latency only).
    expect([...fetched].sort()).toEqual(["b1", "b2", "default"]);
    expect(watcher.snapshot().watchCappedBoards).toEqual(["b1", "b2"]);

    await watcher.pollOnce(); // no duplicate skip notifications per episode
    expect(skipped).toHaveLength(2);
    expect(spawned).toEqual(["default"]);
    watcher.stop();
  });

  it("hint poll force-emits a refresh even when counts are unchanged (content edits)", async () => {
    vi.useFakeTimers();
    try {
      const hints = new Map<string, () => void>();
      const events: string[] = [];
      const watcher = new KanbanChangeWatcher({
        boards: () => ["default"],
        fetchStats: async () => stats(1, 1),
        onChange: (e) => events.push(e.boardSlug),
        watchBoard: (slug, onActivity) => {
          hints.set(slug, onActivity);
          return () => undefined;
        },
      });
      await watcher.pollOnce(); // baseline, no emit
      hints.get("default")?.();
      await vi.advanceTimersByTimeAsync(300);
      expect(events).toEqual(["default"]); // forced refresh despite identical counts
      await watcher.pollOnce(); // scheduled poll stays silent on unchanged counts
      expect(events).toEqual(["default"]);
      watcher.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("respawns an exited watch with backoff and stops cleanly", async () => {
    vi.useFakeTimers();
    try {
      let spawns = 0;
      const exitHolder: { fn: ((error?: Error) => void) | null } = { fn: null };
      const watcher = new KanbanChangeWatcher({
        boards: () => ["default"],
        fetchStats: async () => stats(1, 0),
        onChange: () => undefined,
        watchBoard: (_slug, _onActivity, onExit) => {
          spawns++;
          exitHolder.fn = onExit;
          return () => undefined;
        },
      });
      await watcher.pollOnce();
      expect(spawns).toBe(1);
      exitHolder.fn?.();
      await vi.advanceTimersByTimeAsync(1_999);
      expect(spawns).toBe(1); // 2s backoff not yet elapsed
      await vi.advanceTimersByTimeAsync(1);
      expect(spawns).toBe(2);
      watcher.stop();
      exitHolder.fn?.(); // stopped: no respawn
      await vi.advanceTimersByTimeAsync(5_000);
      expect(spawns).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("trips the circuit breaker after repeated fast exits and stops respawning (REL-6)", async () => {
    vi.useFakeTimers();
    try {
      let spawns = 0;
      const exitHolder: { fn: ((error?: Error) => void) | null } = { fn: null };
      const watcher = new KanbanChangeWatcher({
        boards: () => ["default"],
        fetchStats: async () => stats(1, 0),
        onChange: () => undefined,
        watchBoard: (_slug, _onActivity, onExit) => {
          spawns++;
          exitHolder.fn = onExit;
          return () => undefined;
        },
      });
      await watcher.pollOnce();
      expect(spawns).toBe(1);
      // 9 fast exits respawn with backoff; the 10th trips the breaker.
      // Advance exactly to each retry fire moment so uptime at exit is ~0
      // (fast failure), matching a child that dies immediately every time.
      const backoffs = [2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000, 30_000, 30_000];
      for (let i = 0; i < 9; i++) {
        exitHolder.fn?.();
        await vi.advanceTimersByTimeAsync(backoffs[i] ?? 30_000);
        expect(spawns).toBe(i + 2);
        expect(watcher.snapshot().trippedBoards).toEqual([]);
      }
      exitHolder.fn?.();
      expect(watcher.snapshot().trippedBoards).toEqual(["default"]);
      await vi.advanceTimersByTimeAsync(31_000);
      expect(spawns).toBe(10); // breaker open: no respawn at normal backoff
      watcher.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not respawn a removed board when its stopped watch exits", async () => {
    vi.useFakeTimers();
    try {
      let boards = ["default"];
      let spawns = 0;
      let stops = 0;
      const exitHolder: { fn: ((error?: Error) => void) | null } = { fn: null };
      const watcher = new KanbanChangeWatcher({
        boards: () => boards,
        fetchStats: async () => stats(1, 0),
        onChange: () => undefined,
        watchBoard: (_slug, _onActivity, onExit) => {
          spawns++;
          exitHolder.fn = onExit;
          return () => {
            stops++;
          };
        },
      });
      await watcher.pollOnce();
      expect(spawns).toBe(1);
      boards = [];
      await watcher.pollOnce(); // removal syncs: watch stopped + unregistered
      expect(stops).toBe(1);
      exitHolder.fn?.(); // late close event from the stopped child
      await vi.advanceTimersByTimeAsync(35_000);
      expect(spawns).toBe(1); // no flap-respawn of the removed board
      watcher.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("snapshot() reports alive watches and boards at the failure threshold", async () => {
    const watcher = new KanbanChangeWatcher({
      boards: () => ["default", "other"],
      fetchStats: async (slug) => {
        if (slug === "default") throw new Error("cli down");
        return stats(1, 0);
      },
      onChange: () => undefined,
      watchBoard: () => () => undefined,
    });
    await watcher.pollOnce();
    expect(watcher.snapshot()).toEqual({
      aliveWatches: 2,
      trippedBoards: [],
      failingBoards: [],
      watchCappedBoards: [],
    });
    await watcher.pollOnce();
    await watcher.pollOnce();
    expect(watcher.snapshot()).toEqual({
      aliveWatches: 2,
      trippedBoards: [],
      failingBoards: ["default"],
      watchCappedBoards: [],
    });
    watcher.stop();
    expect(watcher.snapshot().aliveWatches).toBe(0);
  });

  it("re-baselines a removed board quietly", async () => {
    let boards = ["default"];
    const events: string[] = [];
    const watcher = new KanbanChangeWatcher({
      boards: () => boards,
      fetchStats: async () => stats(3, 0),
      onChange: (e) => events.push(e.boardSlug),
    });
    await watcher.pollOnce();
    boards = [];
    await watcher.pollOnce();
    boards = ["default"];
    expect(await watcher.pollOnce()).toEqual([]);
    expect(events).toEqual([]);
  });
});
