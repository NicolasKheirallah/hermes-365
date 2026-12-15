import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Hermes365Store } from "@hermes365/persistence";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pruneBackups } from "../services/integration/src/backup-prune.js";
import {
  runScheduledBackupOnce,
  startScheduledBackups,
  type BackupLog,
} from "../services/integration/src/backup-schedule.js";

const tempDirs: string[] = [];
const openStores: Hermes365Store[] = [];

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "h365-backup-schedule-"));
  tempDirs.push(dir);
  return join(dir, "hermes365.db");
}

function makeStore(dbPath: string): Hermes365Store {
  const store = new Hermes365Store(dbPath);
  openStores.push(store);
  return store;
}

afterEach(() => {
  vi.useRealTimers();
  for (const store of openStores.splice(0)) store.close();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface CapturedLog {
  level: string;
  event: string;
  fields?: Record<string, unknown>;
}

function captureLog(): { log: BackupLog; entries: CapturedLog[] } {
  const entries: CapturedLog[] = [];
  const log: BackupLog = (level, event, fields) => entries.push({ level, event, fields });
  return { log, entries };
}

function backupFiles(backupsDir: string): string[] {
  if (!existsSync(backupsDir)) return [];
  return readdirSync(backupsDir).filter((f) => f.startsWith("hermes365-") && f.endsWith(".db"));
}

describe("runScheduledBackupOnce", () => {
  it("creates an integrity-ok backup file and logs success", async () => {
    const dbPath = tempDbPath();
    const store = makeStore(dbPath);
    const { log, entries } = captureLog();

    const ok = await runScheduledBackupOnce(store, dbPath, log);

    expect(ok).toBe(true);
    const backupsDir = join(join(dbPath, ".."), "backups");
    const files = backupFiles(backupsDir);
    expect(files).toHaveLength(1);
    const probe = new DatabaseSync(join(backupsDir, files[0] ?? ""), { readOnly: true });
    try {
      const rows = probe.prepare("PRAGMA integrity_check").all() as Array<Record<string, unknown>>;
      expect(Object.values(rows[0] ?? {})[0]).toBe("ok");
    } finally {
      probe.close();
    }
    const scheduled = entries.find((e) => e.event === "db.backup.scheduled");
    expect(scheduled?.level).toBe("info");
    expect(String(scheduled?.fields?.backupFile)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("prunes retention to the newest 14 backups including pruned wal sidecars", async () => {
    const dbPath = tempDbPath();
    const store = makeStore(dbPath);
    const backupsDir = join(join(dbPath, ".."), "backups");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(backupsDir, { recursive: true });
    const base = Date.parse("2026-12-01T00:00:00Z");
    for (let i = 0; i < 16; i++) {
      const f = join(backupsDir, `hermes365-backup-${String(i).padStart(2, "0")}.db`);
      writeFileSync(f, `db-${i}`);
      const t = new Date(base + i * 1000);
      utimesSync(f, t, t);
    }
    writeFileSync(join(backupsDir, "hermes365-backup-00.db-wal"), "orphan-wal");

    const { log } = captureLog();
    const ok = await runScheduledBackupOnce(store, dbPath, log);

    expect(ok).toBe(true);
    const remaining = backupFiles(backupsDir);
    // 16 pre-created + 1 fresh backup = 17 candidates, newest 14 retained.
    expect(remaining).toHaveLength(14);
    expect(remaining).not.toContain("hermes365-backup-00.db");
    expect(remaining).not.toContain("hermes365-backup-01.db");
    expect(remaining).not.toContain("hermes365-backup-02.db");
    expect(remaining).toContain("hermes365-backup-03.db");
    expect(existsSync(join(backupsDir, "hermes365-backup-00.db-wal"))).toBe(false);
  });

  it("logs an error and returns false (never throws) when backupTo fails", async () => {
    const dbPath = tempDbPath();
    const failingStore = {
      backupTo: async (): Promise<void> => {
        throw new Error("disk full");
      },
    };
    const { log, entries } = captureLog();

    const ok = await runScheduledBackupOnce(failingStore, dbPath, log);

    expect(ok).toBe(false);
    expect(backupFiles(join(join(dbPath, ".."), "backups"))).toEqual([]);
    const failed = entries.find((e) => e.event === "db.backup.scheduled_failed");
    expect(failed?.level).toBe("error");
    expect(String(failed?.fields?.error)).toContain("disk full");
  });
});

describe("startScheduledBackups", () => {
  it("stop() prevents the timer from firing; an active timer fires runScheduledBackupOnce", async () => {
    const dbPath = tempDbPath();
    const store = makeStore(dbPath);
    const backupsDir = join(join(dbPath, ".."), "backups");
    const { log } = captureLog();

    vi.useFakeTimers();
    try {
      const stopEarly = startScheduledBackups(store, dbPath, log, 1_000);
      stopEarly();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(backupFiles(backupsDir)).toEqual([]);

      const stop = startScheduledBackups(store, dbPath, log, 1_000);
      await vi.advanceTimersByTimeAsync(1_000);
      stop();
      // Backup publish is atomic (temp file + rename), so the destination
      // appears only when the async backup completes — await that landing
      // on real timers instead of asserting mid-flight.
      vi.useRealTimers();
      await vi.waitFor(() => {
        expect(backupFiles(backupsDir)).toHaveLength(1);
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("shouldRunStartupCatchUp", () => {
  it("is true for a missing/empty backups dir and stale newest backup, false when fresh", async () => {
    const { shouldRunStartupCatchUp } = await import("../services/integration/src/backup-schedule.js");
    const dir = mkdtempSync(join(tmpdir(), "h365-catchup-"));
    tempDirs.push(dir);
    const now = Date.parse("2026-12-15T12:00:00Z");
    expect(shouldRunStartupCatchUp(dir, now)).toBe(true);
    const fresh = join(dir, "hermes365-fresh.db");
    // Well-formed SQLite header (512-byte pages, 1 declared page, 512 bytes
    // present) so the completeness sniff counts it as a genuine backup.
    const header = Buffer.alloc(512);
    header.write("SQLite format 3\0", 0, "utf8");
    header.writeUInt16BE(512, 16);
    header.writeUInt32BE(1, 28);
    writeFileSync(fresh, header);
    const freshTime = new Date(now - 60 * 60 * 1000);
    utimesSync(fresh, freshTime, freshTime);
    expect(shouldRunStartupCatchUp(dir, now)).toBe(false);
    const staleTime = new Date(now - 25 * 60 * 60 * 1000);
    utimesSync(fresh, staleTime, staleTime);
    expect(shouldRunStartupCatchUp(dir, now)).toBe(true);
  });
});

describe("shouldRunStartupCatchUp snapshot exclusion", () => {
  it("ignores fresh pre-restore snapshots when deciding catch-up", async () => {
    const { shouldRunStartupCatchUp } = await import("../services/integration/src/backup-schedule.js");
    const dir = mkdtempSync(join(tmpdir(), "h365-catchup-snap-"));
    tempDirs.push(dir);
    const now = Date.parse("2026-12-15T12:00:00Z");
    const snap = join(dir, "hermes365-pre-restore-2026-12-15T11-00-00-000Z.db");
    writeFileSync(snap, "snapshot");
    const t = new Date(now - 60 * 60 * 1000);
    utimesSync(snap, t, t);
    // A fresh pre-restore snapshot alone must not suppress the scheduled catch-up.
    expect(shouldRunStartupCatchUp(dir, now)).toBe(true);
  });
});

describe("shouldRunStartupCatchUp truncation guard", () => {
  it("ignores files whose declared page count exceeds their actual length", async () => {
    const { shouldRunStartupCatchUp } = await import("../services/integration/src/backup-schedule.js");
    const dir = mkdtempSync(join(tmpdir(), "h365-catchup-trunc-"));
    tempDirs.push(dir);
    const now = Date.parse("2026-12-15T12:00:00Z");
    const partial = join(dir, "hermes365-truncated.db");
    // Valid header declaring 4 pages of 512 bytes, but only one page present:
    // the signature of a backupTo interrupted mid-write.
    const header = Buffer.alloc(512);
    header.write("SQLite format 3\0", 0, "utf8");
    header.writeUInt16BE(512, 16);
    header.writeUInt32BE(4, 28);
    writeFileSync(partial, header);
    const t = new Date(now - 60 * 1000);
    utimesSync(partial, t, t);
    expect(shouldRunStartupCatchUp(dir, now)).toBe(true);
  });
});

describe("pruneBackups pre-restore snapshot retention", () => {
  it("keeps only the newest 5 pre-restore snapshots (and prunes their -wal)", () => {
    const dir = mkdtempSync(join(tmpdir(), "h365-prune-snap-"));
    tempDirs.push(dir);
    const base = Date.parse("2026-12-01T00:00:00Z");
    for (let i = 0; i < 7; i++) {
      const f = join(dir, `hermes365-pre-restore-2026-12-0${i + 1}.db`);
      writeFileSync(f, `snap-${i}`);
      const t = new Date(base + i * 1000);
      utimesSync(f, t, t);
    }
    writeFileSync(join(dir, "hermes365-pre-restore-2026-12-01.db-wal"), "orphan-wal");

    pruneBackups(dir, 14);

    const remaining = readdirSync(dir).filter((f) => f.endsWith(".db"));
    expect(remaining).toHaveLength(5);
    expect(remaining).toContain("hermes365-pre-restore-2026-12-07.db");
    expect(remaining).toContain("hermes365-pre-restore-2026-12-03.db");
    expect(remaining).not.toContain("hermes365-pre-restore-2026-12-02.db");
    expect(remaining).not.toContain("hermes365-pre-restore-2026-12-01.db");
    expect(existsSync(join(dir, "hermes365-pre-restore-2026-12-01.db-wal"))).toBe(false);
  });
});

describe("shouldRunStartupCatchUp partial-file guard", () => {
  it("ignores fresh non-SQLite files (crash-partial backups) for recency", async () => {
    const { shouldRunStartupCatchUp } = await import("../services/integration/src/backup-schedule.js");
    const dir = mkdtempSync(join(tmpdir(), "h365-catchup-partial-"));
    tempDirs.push(dir);
    const now = Date.parse("2026-12-15T12:00:00Z");
    const partial = join(dir, "hermes365-partial.db");
    writeFileSync(partial, "half-written-garbage");
    const t = new Date(now - 60 * 1000);
    utimesSync(partial, t, t);
    expect(shouldRunStartupCatchUp(dir, now)).toBe(true);
  });
});
