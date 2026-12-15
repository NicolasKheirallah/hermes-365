import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { basename, dirname, join } from "node:path";

export type RestoreOutcome = "restored" | "swap-failed" | "rejected-corrupt" | "rejected-unreadable" | "no-op";

/** Matches the logEvent(level, event, fields) shape from logger.ts. */
export type RestoreLog = (level: "info" | "error", event: string, fields?: Record<string, unknown>) => void;

/**
 * Applies a staged restore staged by POST /api/v1/system/restore
 * (`<dbPath>.restore-pending`), if one exists. Ordering: verify the staged
 * file's integrity -> move the current DB (+wal) aside into backups/ as a
 * pre-restore snapshot -> delete the stale shm -> rename the staged file in.
 * A crash mid-swap leaves either the old DB or a diagnosable aside copy (plus
 * the staged file for a retry). Corrupt and unreadable staged files are
 * deleted so a bad stage cannot error-log every boot; the source backup in
 * backups/ is untouched and can be re-staged.
 * Must run before the store is opened on dbPath.
 */
export function applyPendingRestore(dbPath: string, log: RestoreLog): RestoreOutcome {
  const pendingRestore = `${dbPath}.restore-pending`;
  // Sweep staging temps leaked by a crash mid-copy (audit REL-2 follow-up):
  // they are never valid restore candidates and must not accumulate.
  try {
    const dir = dirname(dbPath);
    for (const entry of readdirSync(dir)) {
      if (entry.startsWith(`${basename(pendingRestore)}.tmp-`)) {
        rmSync(join(dir, entry), { force: true });
      }
    }
  } catch {
    /* best effort sweep */
  }
  if (dbPath === ":memory:" || !existsSync(pendingRestore)) return "no-op";

  let verdict: unknown;
  let readable = true;
  try {
    const probe = new DatabaseSync(pendingRestore, { readOnly: true });
    try {
      const rows = probe.prepare("PRAGMA integrity_check").all() as Array<Record<string, unknown>>;
      verdict = rows.length === 1 ? Object.values(rows[0] ?? {})[0] : "multiple-rows";
    } finally {
      probe.close();
    }
  } catch (err) {
    readable = false;
    log("error", "db.restore_rejected_unreadable", {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  if (!readable) {
    rmSync(pendingRestore, { force: true, recursive: true });
    return "rejected-unreadable";
  }

  if (verdict !== "ok") {
    rmSync(pendingRestore, { force: true, recursive: true });
    log("error", "db.restore_rejected_corrupt", { verdict: String(verdict) });
    return "rejected-corrupt";
  }

  let aside: string | null = null;
  try {
    const backupsDir = join(dirname(dbPath), "backups");
    mkdirSync(backupsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    aside = join(backupsDir, `hermes365-pre-restore-${stamp}.db`);
    if (existsSync(dbPath)) renameSync(dbPath, aside);
    if (existsSync(`${dbPath}-wal`)) renameSync(`${dbPath}-wal`, `${aside}-wal`);
    rmSync(`${dbPath}-shm`, { force: true });
    renameSync(pendingRestore, dbPath);
    // fsync the parent dir so the swap rename survives OS crash (REL-5);
    // best-effort where the platform refuses it (e.g. Windows dir handles).
    try {
      const dirFd = openSync(dirname(dbPath), "r");
      try {
        fsyncSync(dirFd);
      } finally {
        closeSync(dirFd);
      }
    } catch {
      /* best effort */
    }
    log("info", "db.restored_at_startup", {
      backupFile: "restore-pending",
      preRestoreSnapshot: aside,
    });
    return "restored";
  } catch (err) {
    log("error", "db.restore_swap_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    // Roll back: if the current DB was moved aside but the staged rename
    // failed, put the original back so the store never boots a fresh empty DB.
    try {
      if (aside && existsSync(aside) && !existsSync(dbPath)) {
        renameSync(aside, dbPath);
        if (existsSync(`${aside}-wal`)) renameSync(`${aside}-wal`, `${dbPath}-wal`);
        log("info", "db.restore_rolled_back", { snapshot: aside });
      }
    } catch {
      // Rollback is best-effort; the aside copy remains diagnosable in backups/.
    }
    return "swap-failed";
  }
}
