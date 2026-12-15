import { execFile, spawn } from "node:child_process";
import type { CommandRunner } from "./hermes-cli-bridge.js";
import { assertSafeSlug } from "./guards.js";
import { needsWindowsShell, quoteWindowsShellArgs } from "./shell-spawn.js";

/**
 * Kanban watch lifecycle extracted from HermesCliBridge: stats snapshots for
 * the checker's fingerprint poll, plus the long-lived `hermes kanban watch`
 * child management (activity-hint streaming, watcher stop via SIGTERM with
 * SIGKILL/taskkill escalation). Constructed with the shared runner + binPath;
 * the public HermesCliBridge API delegates here so callers stay unchanged.
 * The watch itself spawns directly (CommandRunner is request/response only).
 */
export class HermesKanbanWatchBridge {
  constructor(
    private readonly binPath: string,
    private readonly runner: CommandRunner,
  ) {}

  /** Per-status/per-assignee counts (JSON when available, raw text otherwise). */
  async getKanbanStats(boardSlug: string): Promise<unknown> {
    assertSafeSlug(boardSlug);
    const { stdout } = await this.runner(this.binPath, ["kanban", "--board", boardSlug, "stats", "--json"]);
    try {
      return JSON.parse(stdout) as unknown;
    } catch {
      return { raw: stdout };
    }
  }

  /**
   * Streams `hermes kanban watch` for one board as activity hints: the
   * banner line is skipped, every subsequent stdout line invokes onActivity
   * (line formats are upstream human text, since callers treat them purely as
   * "something changed, re-check stats"). onExit fires exactly once when the
   * process ends or fails to spawn. Returns an idempotent stop function.
   * Does not route through CommandRunner (which is request/response only).
   */
  watchKanbanBoard(
    boardSlug: string,
    handlers: { onActivity: () => void; onExit: (error?: Error) => void },
  ): () => void {
    assertSafeSlug(boardSlug);
    const watchArgs = ["kanban", "--board", boardSlug, "watch", "--interval", "1"];
    const useShell = needsWindowsShell(this.binPath);
    const child = spawn(this.binPath, useShell ? quoteWindowsShellArgs(watchArgs) : watchArgs, {
      stdio: ["ignore", "pipe", "pipe"],
      shell: useShell,
    });
    let buffer = "";
    let sawBanner = false;
    let exited = false;
    const finish = (error?: Error) => {
      if (exited) return;
      exited = true;
      handlers.onExit(error);
    };
    child.stdout?.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!sawBanner) {
          sawBanner = true; // "Watching kanban events (initial board '…')."
          continue;
        }
        if (!line.trim()) continue;
        // Worker heartbeats are timer noise, not board mutations: skip them
        // so hint polls only fire on real task events. Unparseable lines
        // still hint (fail-open; the stats fingerprint confirms changes).
        const kind = line.match(/^\[[^\]]+\]\s+\S+\s+(\S+)\s+\(/)?.[1];
        if (kind === "heartbeat") continue;
        handlers.onActivity();
      }
    });
    child.stderr?.on("data", () => undefined); // drained; hints come from stdout
    child.on("error", (err) => finish(err instanceof Error ? err : new Error(String(err))));
    child.on("close", () => finish());
    let stopped = false;
    let killTimer: ReturnType<typeof setTimeout> | null = null;
    child.on("close", () => {
      if (killTimer) clearTimeout(killTimer);
    });
    return () => {
      if (stopped) return;
      stopped = true;
      const killTree = () => {
        if (child.pid) execFile("taskkill", ["/pid", String(child.pid), "/t", "/f"], () => undefined);
      };
      if (process.platform === "win32" && child.pid) {
        // Shell-spawned .bat/.cmd shims run the real CLI as a grandchild;
        // child.kill() would orphan it, and the orphan holds our stdout pipe
        // open so 'close' never fires. Kill the whole tree instead — and do
        // NOT SIGTERM first: child.kill() terminates the shell instantly,
        // after which taskkill can no longer enumerate the tree.
        killTree();
      } else {
        child.kill("SIGTERM");
      }
      // Escalate: a SIGTERM-ignoring hung watch must not orphan per restart.
      killTimer = setTimeout(() => {
        if (process.platform === "win32") killTree();
        else child.kill("SIGKILL");
      }, 2_000);
      killTimer.unref?.();
    };
  }
}
