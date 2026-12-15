import { closeSync, fstatSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { pruneBackups } from "./backup-prune.js";

/** Structural subset of Hermes365Store used by the scheduled backup. */
export interface BackupStore {
  backupTo(destinationPath: string): Promise<void>;
}

/** Matches the logEvent(level, event, fields) shape from logger.ts. */
export type BackupLog = (level: "info" | "error", event: string, fields?: Record<string, unknown>) => void;

const DAY_MS = 24 * 60 * 60 * 1000;
const RETAINED_BACKUPS = 14;

/**
 * Runs one scheduled hot backup: backupTo into `<dbDir>/backups/`, then
 * retention pruning (newest 14, same as the manual POST /system/backup) and
 * a structured log line. Never throws: failures are logged and reported by
 * the false return so a timer tick cannot crash the process.
 */
export async function runScheduledBackupOnce(store: BackupStore, dbPath: string, log: BackupLog): Promise<boolean> {
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backupsDir = join(dirname(dbPath), "backups");
    const dest = join(backupsDir, `hermes365-${stamp}.db`);
    await store.backupTo(dest);
    pruneBackups(backupsDir, RETAINED_BACKUPS);
    log("info", "db.backup.scheduled", { backupFile: stamp });
    return true;
  } catch (err) {
    log("error", "db.backup.scheduled_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * True when `path` looks like a complete SQLite database file: magic string,
 * a sane page size, and a declared database size (in pages, header offset 28)
 * that the actual file length covers. A crash mid-backupTo can leave a file
 * with a valid header but truncated pages; the declared-size check rejects
 * those so they never count as a fresh backup. (VACUUM INTO / backup-API
 * outputs are standalone-consistent, so declared == actual for real backups.)
 */
function looksCompleteSqlite(path: string): boolean {
  let fd: number | null = null;
  try {
    fd = openSync(path, "r");
    const buf = Buffer.alloc(32);
    const read = readSync(fd, buf, 0, 32, 0);
    if (read < 32 || buf.toString("utf8", 0, 16) !== "SQLite format 3\0") return false;
    const pageSizeField = buf.readUInt16BE(16);
    const pageSize = pageSizeField === 1 ? 65536 : pageSizeField;
    const declaredPages = buf.readUInt32BE(28);
    if (pageSize < 512 || declaredPages === 0) return false;
    return fstatSync(fd).size >= pageSize * declaredPages;
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // Already closed by a failed read path.
      }
    }
  }
}

/**
 * True when no complete backup exists in the last 24h (or the directory is
 * unreadable/empty), so a service that was down at backup time catches up
 * once at startup instead of waiting a full interval.
 */
export function shouldRunStartupCatchUp(backupsDir: string, nowMs: number = Date.now()): boolean {
  try {
    const files = readdirSync(backupsDir).filter(
      (f) =>
        f.startsWith("hermes365-") &&
        f.endsWith(".db") &&
        !f.startsWith("hermes365-pre-restore-") &&
        looksCompleteSqlite(join(backupsDir, f)),
    );
    if (files.length === 0) return true;
    const newest = Math.max(...files.map((f) => statSync(join(backupsDir, f)).mtimeMs));
    // Negative age (backward clock correction after the backup) must not
    // suppress catch-up until mtime+24h. Treat future mtimes as due.
    return nowMs - newest > DAY_MS || newest > nowMs;
  } catch {
    return true;
  }
}

/**
 * Starts the daily scheduled-backup timer (unref'd so it never keeps the
 * process alive on its own). Returns a stop function that clears the timer.
 * Production cadence (>= 1h intervals) also runs one catch-up backup at
 * startup when the newest existing backup is older than 24h.
 */
export function startScheduledBackups(
  store: BackupStore,
  dbPath: string,
  log: BackupLog,
  intervalMs: number = DAY_MS,
): () => void {
  if (intervalMs >= 60 * 60 * 1000 && shouldRunStartupCatchUp(join(dirname(dbPath), "backups"))) {
    void runScheduledBackupOnce(store, dbPath, log);
  }
  const timer = setInterval(() => {
    void runScheduledBackupOnce(store, dbPath, log);
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
