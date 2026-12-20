import { spawn, type ChildProcess } from "node:child_process";

/**
 * Activity-scoped sleep prevention for macOS background execution.
 * Spawns `caffeinate -i` ONLY while active runs exist (opt-in via
 * HERMES365_PREVENT_SLEEP=true) and releases it immediately once idle so
 * battery life is preserved when no autonomous work is in flight.
 */
export interface SleepGuard {
  sync(activeCount: number): void;
  isHolding(): boolean;
  stop(): void;
}

export function createSleepGuard(opts: {
  enabled: boolean;
  platform?: NodeJS.Platform;
  spawnImpl?: typeof spawn;
  onEvent?: (event: "acquired" | "released" | "error", detail?: string) => void;
}): SleepGuard {
  const platform = opts.platform ?? process.platform;
  const spawnFn = opts.spawnImpl ?? spawn;
  let child: ChildProcess | null = null;

  const release = (): void => {
    if (!child) return;
    const proc = child;
    child = null;
    try {
      proc.kill("SIGTERM");
    } catch {
      /* already exited */
    }
    opts.onEvent?.("released");
  };

  const acquire = (): void => {
    if (child || !opts.enabled || platform !== "darwin") return;
    try {
      const proc = spawnFn("/usr/bin/caffeinate", ["-i"], {
        stdio: "ignore",
        detached: false,
      });
      proc.unref?.();
      proc.once("exit", () => {
        if (child === proc) child = null;
      });
      proc.once("error", (err) => {
        if (child === proc) child = null;
        opts.onEvent?.("error", err.message);
      });
      child = proc;
      opts.onEvent?.("acquired");
    } catch (err) {
      opts.onEvent?.("error", err instanceof Error ? err.message : String(err));
    }
  };

  return {
    sync(activeCount: number): void {
      if (!opts.enabled || platform !== "darwin") return;
      if (activeCount > 0) acquire();
      else release();
    },
    isHolding(): boolean {
      return child !== null;
    },
    stop(): void {
      release();
    },
  };
}
