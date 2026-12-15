/**
 * Graceful shutdown sequencing for the integration service, extracted from
 * index.ts so the drain logic is unit-testable: stop the watcher, close both
 * HTTP servers (drains in-flight requests), close the store, exit 0, with a
 * force-exit backstop if a server close hangs. Idempotent: only the first
 * signal runs the sequence.
 */
export interface ClosableServer {
  close(callback?: (error?: Error) => void): void;
  /** Drop idle keep-alive connections so close() can complete (Node >=18.2). */
  closeIdleConnections?: () => void;
  /** Force-close every remaining connection (e.g. long-lived SSE streams). */
  closeAllConnections?: () => void;
}

export interface ShutdownDeps {
  servers: ClosableServer[];
  stopWatcher: () => void;
  closeStore: () => void;
  exit: (code: number) => void;
  log: (level: "info" | "error", event: string, fields?: Record<string, unknown>) => void;
  /** Force-exit backstop when a server close never completes (default 5s). */
  forceExitMs?: number;
  /**
   * Grace period for in-flight requests before remaining connections are
   * force-closed so long-lived SSE streams cannot hang the drain
   * (default 2s, capped below forceExitMs).
   */
  drainGraceMs?: number;
}

export function createShutdownHandler(deps: ShutdownDeps): (signal: string, exitCode?: number) => Promise<void> {
  let shuttingDown = false;
  const closeServer = (s: ClosableServer): Promise<void> =>
    new Promise((resolve) => {
      s.close(() => resolve());
    });
  // A crash (uncaughtException, exitCode 1) arriving mid-drain must upgrade
  // the pending exit code, not be swallowed by idempotency.
  let pendingExitCode = 0;
  return async (signal: string, exitCode = 0): Promise<void> => {
    if (shuttingDown) {
      pendingExitCode = Math.max(pendingExitCode, exitCode);
      return;
    }
    shuttingDown = true;
    pendingExitCode = exitCode;
    deps.log("info", "server.shutting_down", { signal });
    const forceExitMs = deps.forceExitMs ?? 5_000;
    const force = setTimeout(() => deps.exit(1), forceExitMs);
    force.unref?.();
    try {
      deps.stopWatcher();
    } catch (err) {
      // One failing stop (e.g. a wedged watcher entry) must not abort the
      // drain: servers and store still close below.
      deps.log("error", "server.stop_watcher_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    const closing = Promise.allSettled(deps.servers.map(closeServer));
    // SSE streams and keep-alive sockets never finish on their own; after the
    // grace window, force-close them so server.close() settles and a normal
    // SIGTERM/SIGINT drains with exit 0 instead of hitting the backstop.
    const graceMs = Math.min(deps.drainGraceMs ?? 2_000, forceExitMs);
    const grace = setTimeout(() => {
      for (const s of deps.servers) {
        try {
          s.closeIdleConnections?.();
          s.closeAllConnections?.();
        } catch {
          // A broken close must not break the drain sequence.
        }
      }
    }, graceMs);
    grace.unref?.();
    try {
      await closing;
    } finally {
      clearTimeout(grace);
    }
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
      deps.exit(pendingExitCode);
    }
  };
}
