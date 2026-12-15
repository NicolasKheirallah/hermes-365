/**
 * Detects external Kanban board changes (agents/users acting via Hermes CLI
 * or other clients) by diffing `hermes kanban stats --json` fingerprints.
 *
 * Intentionally count-based (by_status/by_assignee) for the scheduled poll:
 * title-only edits that keep counts identical are not detected there. Two
 * detection paths share the same fingerprint processing:
 *  - a scheduled full poll (default 30s), and
 *  - optional native `hermes kanban watch` activity hints (banner skipped,
 *    heartbeat events filtered at the bridge, every other event line is a
 *    "re-check this board now" hint) which cut detection latency to ~1s
 *    when a spawner is injected. Hint-triggered polls also force-emit a
 *    refresh when counts are unchanged, so content edits (title/comment)
 *    surface in clients that refetch on the event; scheduled polls never
 *    force-emit. The scheduled poll remains the safety net if a watch
 *    process dies (watches respawn with backoff; stop() tears down all).
 */

export type KanbanStatsFetcher = (boardSlug: string) => Promise<unknown>;

/** Starts a board watch; returns a stop function. onExit fires once at end. */
export type KanbanBoardWatcher = (
  boardSlug: string,
  onActivity: () => void,
  onExit: (error?: Error) => void,
) => () => void;

export interface KanbanChangeEvent {
  boardSlug: string;
  previous: unknown;
  current: unknown;
}

/** Point-in-time watcher health for metrics surfacing. */
const MAX_WATCH_FAST_FAILURES = 10;
const WATCH_CIRCUIT_RETRY_MS = 5 * 60_000;

export interface KanbanWatcherState {
  /** Native watch processes currently registered (0 when unwired/stopped). */
  aliveWatches: number;
  /** Boards whose watch circuit breaker tripped after repeated fast failures (audit REL-6). */
  trippedBoards?: string[];
  /** Boards at ≥3 consecutive fetch failures (the onError streak threshold). */
  failingBoards: string[];
  /** Boards beyond the native-watch cap: stats-polled but with no watch child. */
  watchCappedBoards: string[];
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

/** Fingerprint over the change-relevant stats fields only (ignores `now`/ages). */
export function kanbanStatsFingerprint(stats: unknown): string {
  if (stats === null || typeof stats !== "object") return stableStringify(stats);
  const s = stats as Record<string, unknown>;
  return stableStringify({ by_status: s.by_status ?? null, by_assignee: s.by_assignee ?? null });
}

type FetchResult = { ok: true; stats: unknown } | { ok: false };

interface WatchEntry {
  stop: () => void;
  retryTimer: ReturnType<typeof setTimeout> | null;
  backoffMs: number;
  spawnedAt: number;
  /** False once the child exited (respawn pending) or failed to spawn. */
  alive: boolean;
}

export class KanbanChangeWatcher {
  private readonly boards: () => string[];
  private readonly fetchStats: KanbanStatsFetcher;
  private readonly onChange: (event: KanbanChangeEvent) => void;
  private readonly onError?: (boardSlug: string, consecutiveFailures: number) => void;
  private readonly intervalMs: number;
  private readonly maxConcurrentFetches: number;
  private readonly maxWatchBoards: number;
  private readonly onWatchSkipped?: (boardSlug: string, cap: number) => void;
  private readonly watchBoard?: KanbanBoardWatcher;
  /** Boards already cap-notified; pruned when they leave the board set or get a watch. */
  private readonly capNotified = new Set<string>();
  private readonly lastFingerprint = new Map<string, string>();
  private readonly consecutiveFailures = new Map<string, number>();
  private readonly watches = new Map<string, WatchEntry>();
  /** Consecutive fast exits / spawn throws per board (circuit breaker, REL-6). */
  private readonly watchFastFailures = new Map<string, number>();
  private readonly watchTripped = new Set<string>();
  private readonly hintTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Boards whose hint arrived while a poll was already running; drained
   * when the poll finishes instead of being dropped after retry attempts. */
  private readonly pendingHints = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private stopping = false;

  constructor(options: {
    boards: () => string[];
    fetchStats: KanbanStatsFetcher;
    onChange: (event: KanbanChangeEvent) => void;
    /** Called once per failure streak, when it reaches 3 consecutive failures. */
    onError?: (boardSlug: string, consecutiveFailures: number) => void;
    intervalMs?: number;
    /** Bound on simultaneous stats CLI spawns per poll (default 4). */
    maxConcurrentFetches?: number;
    /** Optional native watch spawner; hints trigger single-board polls. */
    watchBoard?: KanbanBoardWatcher;
    /**
     * Cap on persistent native watch children (default 32; 0 disables native
     * watches). Boards beyond the cap stay covered by the scheduled poll.
     * Board order decides priority — production lists "default" first.
     */
    maxWatchBoards?: number;
    /** Called once per board when it first exceeds the watch cap. */
    onWatchSkipped?: (boardSlug: string, cap: number) => void;
  }) {
    this.boards = options.boards;
    this.fetchStats = options.fetchStats;
    this.onChange = options.onChange;
    this.onError = options.onError;
    this.intervalMs = options.intervalMs ?? 30_000;
    this.maxConcurrentFetches = Math.max(1, options.maxConcurrentFetches ?? 4);
    this.maxWatchBoards = Math.max(0, Math.floor(options.maxWatchBoards ?? 32));
    this.onWatchSkipped = options.onWatchSkipped;
    this.watchBoard = options.watchBoard;
  }

  /** Polls every configured board once; returns slugs whose fingerprint changed. */
  async pollOnce(): Promise<string[]> {
    if (this.polling) return [];
    this.polling = true;
    const changed: string[] = [];
    try {
      const boards = [...new Set(this.boards())];
      this.syncWatches(boards);
      // Bounded-concurrent fetch phase (the CLI spawns are the slow part);
      // the processing loop below stays sequential in board order, so
      // fingerprints, failure streaks, and onChange order are unchanged.
      const results = new Array<FetchResult>(boards.length);
      let next = 0;
      const workerCount = Math.min(this.maxConcurrentFetches, boards.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (next < boards.length) {
          const index = next++;
          const boardSlug = boards[index];
          if (boardSlug === undefined) break;
          try {
            results[index] = { ok: true, stats: await this.fetchStats(boardSlug) };
          } catch {
            results[index] = { ok: false };
          }
        }
      });
      await Promise.all(workers);

      for (let i = 0; i < boards.length; i++) {
        const boardSlug = boards[i] ?? "";
        const result = results[i] ?? { ok: false as const };
        if (this.processBoardResult(boardSlug, result)) changed.push(boardSlug);
      }
      // Forget removed boards so a re-added board re-baselines quietly.
      for (const known of [...this.lastFingerprint.keys()]) {
        if (!boards.includes(known)) this.lastFingerprint.delete(known);
      }
      for (const known of [...this.consecutiveFailures.keys()]) {
        if (!boards.includes(known)) this.consecutiveFailures.delete(known);
      }
      return changed;
    } finally {
      this.polling = false;
      this.drainPendingHints();
    }
  }

  /** Single-board fetch + process (watch-hint path). */
  private async pollBoard(boardSlug: string, opts?: { forceEmitOnUnchanged?: boolean }): Promise<void> {
    let result: FetchResult;
    try {
      result = { ok: true, stats: await this.fetchStats(boardSlug) };
    } catch {
      result = { ok: false };
    }
    this.processBoardResult(boardSlug, result, opts);
  }

  /** Applies one board's fetch outcome; returns true when a change emitted. */
  private processBoardResult(
    boardSlug: string,
    result: FetchResult,
    opts?: { forceEmitOnUnchanged?: boolean },
  ): boolean {
    if (!result.ok) {
      const failures = (this.consecutiveFailures.get(boardSlug) ?? 0) + 1;
      this.consecutiveFailures.set(boardSlug, failures);
      if (failures === 3) {
        try {
          this.onError?.(boardSlug, failures);
        } catch {
          // Listener errors must not break the polling loop.
        }
      }
      return false; // Transient CLI failure: keep last fingerprint.
    }
    this.consecutiveFailures.delete(boardSlug);
    const stats = result.stats;
    const fingerprint = kanbanStatsFingerprint(stats);
    const previousFingerprint = this.lastFingerprint.get(boardSlug);
    if (previousFingerprint === undefined) {
      this.lastFingerprint.set(boardSlug, fingerprint);
      return false; // Baseline: first observation is not a change.
    }
    if (fingerprint !== previousFingerprint) {
      this.lastFingerprint.set(boardSlug, fingerprint);
      try {
        this.onChange({ boardSlug, previous: previousFingerprint, current: stats });
      } catch {
        // Listener errors must not break the polling loop.
      }
      return true;
    }
    // Hint-triggered polls force-emit even when counts are unchanged: a
    // native-watch mutation event (edit/comment/attach) proves the board
    // content changed in ways the count fingerprint cannot see, and
    // listeners refetch the board on kanban.updated. Scheduled polls
    // never force-emit.
    if (opts?.forceEmitOnUnchanged) {
      try {
        this.onChange({ boardSlug, previous: previousFingerprint, current: stats });
      } catch {
        // Listener errors must not break the polling loop.
      }
      return true;
    }
    return false;
  }

  private syncWatches(boards: string[]): void {
    if (!this.watchBoard || this.stopping) return;
    const capped = boards.slice(0, this.maxWatchBoards);
    const wanted = new Set(capped);
    for (const [slug, entry] of [...this.watches]) {
      if (!wanted.has(slug)) {
        entry.stop();
        if (entry.retryTimer) clearTimeout(entry.retryTimer);
        this.watches.delete(slug);
        this.watchFastFailures.delete(slug);
        this.watchTripped.delete(slug);
      }
    }
    for (const slug of wanted) {
      this.capNotified.delete(slug);
      if (!this.watches.has(slug)) this.spawnWatch(slug, 1_000);
    }
    // Boards beyond the cap: notify once per continuous capped episode;
    // the scheduled poll still covers them (slower detection latency only).
    const boardSet = new Set(boards);
    for (const slug of boards.slice(this.maxWatchBoards)) {
      if (!this.capNotified.has(slug)) {
        this.capNotified.add(slug);
        try {
          this.onWatchSkipped?.(slug, this.maxWatchBoards);
        } catch {
          // Listener errors must not break the polling loop.
        }
      }
    }
    for (const slug of [...this.capNotified]) {
      if (!boardSet.has(slug)) this.capNotified.delete(slug);
    }
  }

  private spawnWatch(boardSlug: string, backoffMs: number): void {
    if (!this.watchBoard || this.stopping) return;
    const spawnedAt = Date.now();
    let stopFn: () => void = () => undefined;
    const entry: WatchEntry = { stop: () => stopFn(), retryTimer: null, backoffMs, spawnedAt, alive: false };
    try {
      stopFn = this.watchBoard(
        boardSlug,
        () => this.onWatchHint(boardSlug),
        () => {
          entry.alive = false;
          if (this.stopping) return;
          // A removed board's child exit must not respawn it: only the
          // currently-registered entry may schedule a retry.
          if (this.watches.get(boardSlug) !== entry) return;
          const uptimeMs = Date.now() - spawnedAt;
          if (uptimeMs > 10_000) {
            // Healthy long-lived watch: reset the fast-failure counter.
            this.watchFastFailures.delete(boardSlug);
            const nextBackoff = 1_000;
            entry.retryTimer = setTimeout(() => {
              if (!this.stopping) this.spawnWatch(boardSlug, nextBackoff);
            }, nextBackoff);
            entry.retryTimer.unref?.();
            return;
          }
          const failures = (this.watchFastFailures.get(boardSlug) ?? 0) + 1;
          this.watchFastFailures.set(boardSlug, failures);
          if (failures >= MAX_WATCH_FAST_FAILURES) {
            this.tripWatchCircuit(boardSlug, entry);
            return;
          }
          const nextBackoff = Math.min(backoffMs * 2, 30_000);
          entry.retryTimer = setTimeout(() => {
            if (!this.stopping) this.spawnWatch(boardSlug, nextBackoff);
          }, nextBackoff);
          entry.retryTimer.unref?.();
        },
      );
      entry.alive = true;
    } catch (err) {
      // A synchronous spawn throw (e.g. an invalid slug in stored data) must
      // not abort syncWatches for every other board. Log, keep the entry
      // registered (dead), and retry with backoff like a fast-exiting child.
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "kanban_watch_spawn_failed",
          boardSlug,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      const failures = (this.watchFastFailures.get(boardSlug) ?? 0) + 1;
      this.watchFastFailures.set(boardSlug, failures);
      if (failures >= MAX_WATCH_FAST_FAILURES) {
        this.tripWatchCircuit(boardSlug, entry);
      } else {
        const nextBackoff = Math.min(backoffMs * 2, 30_000);
        entry.retryTimer = setTimeout(() => {
          if (!this.stopping && this.watches.get(boardSlug) === entry) this.spawnWatch(boardSlug, nextBackoff);
        }, nextBackoff);
        entry.retryTimer.unref?.();
      }
    }
    this.watches.set(boardSlug, entry);
  }

  /**
   * Circuit breaker (audit REL-6): after MAX_WATCH_FAST_FAILURES consecutive
   * fast exits/spawn throws, stop respawning (a missing CLI would otherwise
   * churn forever across every board). Self-heals after a quiet interval so
   * a fixed CLI is picked up without a service restart. Stats polling (the
   * safety net) is unaffected.
   */
  private tripWatchCircuit(boardSlug: string, entry: WatchEntry): void {
    this.watchTripped.add(boardSlug);
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "kanban_watch_circuit_open",
        boardSlug,
        failures: MAX_WATCH_FAST_FAILURES,
      }),
    );
    entry.retryTimer = setTimeout(() => {
      this.watchFastFailures.delete(boardSlug);
      this.watchTripped.delete(boardSlug);
      if (!this.stopping && this.watches.get(boardSlug) === entry) this.spawnWatch(boardSlug, 1_000);
    }, WATCH_CIRCUIT_RETRY_MS);
    entry.retryTimer.unref?.();
  }

  /** Re-runs hint polls that arrived while a scheduled/hint poll was busy. */
  private drainPendingHints(): void {
    if (this.stopping || this.pendingHints.size === 0) return;
    const slugs = [...this.pendingHints];
    this.pendingHints.clear();
    void (async () => {
      for (const slug of slugs) {
        await this.pollBoardAfterHint(slug, 0);
      }
    })();
  }

  private onWatchHint(boardSlug: string): void {
    if (this.stopping) return;
    const existing = this.hintTimers.get(boardSlug);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.hintTimers.delete(boardSlug);
      void this.pollBoardAfterHint(boardSlug, 0);
    }, 250);
    timer.unref?.();
    this.hintTimers.set(boardSlug, timer);
  }

  private async pollBoardAfterHint(boardSlug: string, attempt: number): Promise<void> {
    if (this.stopping) return;
    if (this.polling) {
      if (attempt >= 5) {
        // Don't drop the hint: park it and drain when the busy poll ends
        // (the scheduled poll's fingerprint pass may still cover the counts,
        // but the force-emit content-edit signal would be lost).
        this.pendingHints.add(boardSlug);
        return;
      }
      const retry = setTimeout(() => void this.pollBoardAfterHint(boardSlug, attempt + 1), 300);
      retry.unref?.();
      return;
    }
    this.polling = true;
    try {
      await this.pollBoard(boardSlug, { forceEmitOnUnchanged: true });
    } finally {
      this.polling = false;
      this.drainPendingHints();
    }
  }

  snapshot(): KanbanWatcherState {
    return {
      // Only running children count as alive; entries sitting in
      // respawn backoff have a dead (or never-started) child.
      aliveWatches: [...this.watches.values()].filter((e) => e.alive).length,
      trippedBoards: [...this.watchTripped].filter((slug) => this.watches.has(slug)),
      failingBoards: [...this.consecutiveFailures.entries()].filter(([, n]) => n >= 3).map(([slug]) => slug),
      watchCappedBoards: this.watchBoard ? [...new Set(this.boards())].slice(this.maxWatchBoards) : [],
    };
  }

  start(): void {
    if (this.timer) return;
    this.stopping = false;
    void this.pollOnce();
    this.timer = setInterval(() => {
      void this.pollOnce();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    this.stopping = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const timer of this.hintTimers.values()) clearTimeout(timer);
    this.hintTimers.clear();
    for (const entry of this.watches.values()) {
      if (entry.retryTimer) clearTimeout(entry.retryTimer);
      entry.stop();
    }
    this.watches.clear();
    // Circuit state does not survive a stop/start cycle (audit REL-6 follow-up).
    this.watchFastFailures.clear();
    this.watchTripped.clear();
  }
}
