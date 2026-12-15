import { existsSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Shared system-metrics alert computation: one implementation feeds both the
 * pull-based /system/metrics endpoint and the push-based alert evaluator
 * (60s tick in index.ts), so the two surfaces can never drift.
 */

export interface BackupStats {
  backupCount: number;
  scheduledBackupCount: number;
  preRestoreSnapshotCount: number;
  newestScheduledBackupMs: number;
}

/** On-disk backup inventory. An in-memory DB has no backups dir; resolving
 * ../backups from ":memory:" would leak the process CWD's backups/ in. */
export function readBackupStats(dbPath: string): BackupStats {
  const stats: BackupStats = {
    backupCount: 0,
    scheduledBackupCount: 0,
    preRestoreSnapshotCount: 0,
    newestScheduledBackupMs: 0,
  };
  try {
    const backupsDir = dbPath === ":memory:" ? "" : resolve(dbPath, "../backups");
    if (backupsDir && existsSync(backupsDir)) {
      const files = readdirSync(backupsDir).filter((f) => f.startsWith("hermes365-") && f.endsWith(".db"));
      stats.backupCount = files.length;
      stats.preRestoreSnapshotCount = files.filter((f) => f.startsWith("hermes365-pre-restore-")).length;
      stats.scheduledBackupCount = stats.backupCount - stats.preRestoreSnapshotCount;
      for (const f of files) {
        if (f.startsWith("hermes365-pre-restore-")) continue;
        try {
          stats.newestScheduledBackupMs = Math.max(
            stats.newestScheduledBackupMs,
            statSync(resolve(backupsDir, f)).mtimeMs,
          );
        } catch {
          // Best-effort recency tracking; ignore vanished files.
        }
      }
    }
  } catch {
    stats.backupCount = 0;
    stats.scheduledBackupCount = 0;
    stats.preRestoreSnapshotCount = 0;
  }
  return stats;
}

export interface SystemAlertInput {
  dbIntegrityOk: boolean;
  scheduledBackupCount: number;
  newestScheduledBackupMs: number;
  deadLetteredApprovals: number;
  /** Null when no watcher is wired; empty array = watching, none failing. */
  watcherFailingBoards: string[] | null;
  unhandledRejections: number;
  nowMs?: number;
}

export function computeSystemAlerts(input: SystemAlertInput): string[] {
  const alerts: string[] = [];
  if (!input.dbIntegrityOk) alerts.push("db_integrity_failed");
  if (input.scheduledBackupCount === 0) alerts.push("no_scheduled_backup");
  else if ((input.nowMs ?? Date.now()) - input.newestScheduledBackupMs > 48 * 60 * 60 * 1000)
    alerts.push("stale_scheduled_backup");
  if (input.deadLetteredApprovals > 0) alerts.push("dead_lettered_approvals");
  if (input.watcherFailingBoards && input.watcherFailingBoards.length > 0) alerts.push("kanban_watcher_failing");
  if (input.unhandledRejections >= 10) alerts.push("unhandled_rejections");
  return alerts;
}

export type SystemAlertTransition = "raised" | "resolved";

export interface SystemAlertEvaluator {
  /** Evaluates once now; emits only transitions since the previous tick. */
  tick: () => string[];
  start: () => void;
  stop: () => void;
  current: () => string[];
}

/**
 * Periodically recomputes the alert set and emits on transitions only:
 * a newly-raised alert broadcasts system.alert + audits system.alert_raised;
 * a cleared alert broadcasts + audits system.alert_resolved. Steady-state
 * ticks are silent. The first tick after start() raises whatever is already
 * active (truthful surfacing at boot, not a transition artifact). Compute
 * and listener failures are swallowed (surfaced via onError) so a broken
 * tick can never kill the timer.
 */
export function createSystemAlertEvaluator(opts: {
  computeAlerts: () => string[];
  broadcast: (event: { type: string; payload: Record<string, unknown> }) => void;
  audit: (action: "system.alert_raised" | "system.alert_resolved", alert: string, activeAlerts: string[]) => void;
  onTransition?: (alert: string, transition: SystemAlertTransition, activeAlerts: string[]) => void;
  onError?: (err: unknown) => void;
  intervalMs?: number;
}): SystemAlertEvaluator {
  let currentSet = new Set<string>();
  let timer: ReturnType<typeof setInterval> | null = null;

  const emit = (alert: string, transition: SystemAlertTransition, activeAlerts: string[]) => {
    try {
      opts.broadcast({ type: "system.alert", payload: { alert, transition, activeAlerts } });
    } catch (err) {
      opts.onError?.(err);
    }
    try {
      opts.audit(transition === "raised" ? "system.alert_raised" : "system.alert_resolved", alert, activeAlerts);
    } catch (err) {
      opts.onError?.(err);
    }
    try {
      opts.onTransition?.(alert, transition, activeAlerts);
    } catch (err) {
      opts.onError?.(err);
    }
  };

  const tick = (): string[] => {
    let next: string[];
    try {
      next = opts.computeAlerts();
    } catch (err) {
      opts.onError?.(err);
      return [...currentSet];
    }
    const nextSet = new Set(next);
    for (const alert of nextSet) if (!currentSet.has(alert)) emit(alert, "raised", [...nextSet]);
    for (const alert of currentSet) if (!nextSet.has(alert)) emit(alert, "resolved", [...nextSet]);
    currentSet = nextSet;
    return [...currentSet];
  };

  return {
    tick,
    start: () => {
      if (timer) return;
      tick();
      timer = setInterval(tick, opts.intervalMs ?? 60_000);
      timer.unref?.();
    },
    stop: () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },
    current: () => [...currentSet],
  };
}
