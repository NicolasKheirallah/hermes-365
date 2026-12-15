/**
 * Graceful shutdown sequencing for the integration service, extracted from
 * index.ts so the drain logic is unit-testable: stop the watcher, close both
 * HTTP servers (drains in-flight requests), close the store, exit 0, with a
 * force-exit backstop if a server close hangs. Idempotent: only the first
 * signal runs the sequence.
 */
export interface ClosableServer {
  close(callback?: (error?: Error) => void): void;
}

export interface ShutdownDeps {
  servers: ClosableServer[];
  stopWatcher: () => void;
  closeStore: () => void;
  exit: (code: number) => void;
  log: (level: "info" | "error", event: string, fields?: Record<string, unknown>) => void;
  /** Force-exit backstop when a server close never completes (default 5s). */
  forceExitMs?: number;
}

export function createShutdownHandler(deps: ShutdownDeps): (signal: string) => Promise<void> {
  let shuttingDown = false;
  const closeServer = (s: ClosableServer): Promise<void> =>
    new Promise((resolve) => {
      s.close(() => resolve());
    });
  return async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    deps.log("info", "server.shutting_down", { signal });
    const force = setTimeout(() => deps.exit(1), deps.forceExitMs ?? 5_000);
    force.unref?.();
    deps.stopWatcher();
    await Promise.allSettled(deps.servers.map(closeServer));
    try {
      deps.closeStore();
    } catch (err) {
      // Never lose the controlled exit to a store-close throw (and never
      // disarm the force-exit backstop before the store is closed).
      deps.log("error", "server.store_close_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      clearTimeout(force);
      deps.exit(0);
    }
  };
}
