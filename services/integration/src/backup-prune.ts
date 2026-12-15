import { readdirSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";

/** How many pre-restore snapshots to retain (the manual revert path after a restore). */
const PRE_RESTORE_KEEP = 5;

function mtimeMs(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    // Vanished between readdir and stat: treat as oldest so it sorts last
    // (pruned first) instead of aborting the whole prune tick.
    return 0;
  }
}

function byMtimeDesc(backupsDir: string, files: string[]): string[] {
  return files.map((f) => resolve(backupsDir, f)).sort((a, b) => mtimeMs(b) - mtimeMs(a));
}

/**
 * Keeps the newest `keep` scheduled backups and the newest
 * {@link PRE_RESTORE_KEEP} pre-restore snapshots (best-effort). Snapshots were
 * previously exempt from pruning entirely, which let them accumulate without
 * bound on a disk-constrained host; five generations of revert path is ample.
 */
export function pruneBackups(backupsDir: string, keep: number): void {
  try {
    const entries = readdirSync(backupsDir);
    // Sweep crash-orphaned atomic-backup temp files (`.<dest>.tmp-<uuid>`)
    // older than a day; fresher ones may belong to an in-flight backup.
    const now = Date.now();
    for (const f of entries) {
      if (
        f.startsWith(".hermes365-") &&
        f.includes(".db.tmp-") &&
        now - mtimeMs(resolve(backupsDir, f)) > 24 * 60 * 60 * 1000
      ) {
        rmSync(resolve(backupsDir, f), { force: true });
      }
    }
    const all = entries.filter((f) => f.startsWith("hermes365-") && f.endsWith(".db"));
    const scheduled = byMtimeDesc(
      backupsDir,
      all.filter((f) => !f.startsWith("hermes365-pre-restore-")),
    );
    const snapshots = byMtimeDesc(
      backupsDir,
      all.filter((f) => f.startsWith("hermes365-pre-restore-")),
    );
    for (const stale of [...scheduled.slice(keep), ...snapshots.slice(PRE_RESTORE_KEEP)]) {
      rmSync(stale, { force: true });
      // Pre-restore aside WAL sidecars never match the .db filter; prune the
      // companion of every pruned backup so orphans cannot accumulate.
      rmSync(`${stale}-wal`, { force: true });
    }
  } catch {
    // Backup retention is best-effort; never fail the caller for it.
  }
}
