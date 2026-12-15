import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { applyPendingRestore, type RestoreLog } from "../services/integration/src/restore-apply.js";

const tempDirs: string[] = [];

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "h365-restore-apply-"));
  tempDirs.push(dir);
  return join(dir, "hermes365.db");
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeDb(path: string, marker: string): void {
  const db = new DatabaseSync(path);
  try {
    db.exec("CREATE TABLE marker (v TEXT)");
    db.prepare("INSERT INTO marker VALUES (?)").run(marker);
  } finally {
    db.close();
  }
}

function readMarker(path: string): string {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = db.prepare("SELECT v FROM marker").all() as Array<Record<string, unknown>>;
    return String(rows[0]?.v ?? "");
  } finally {
    db.close();
  }
}

interface CapturedLog {
  level: string;
  event: string;
  fields?: Record<string, unknown>;
}

function captureLog(): { log: RestoreLog; entries: CapturedLog[] } {
  const entries: CapturedLog[] = [];
  const log: RestoreLog = (level, event, fields) => entries.push({ level, event, fields });
  return { log, entries };
}

describe("applyPendingRestore (staged restore startup swap)", () => {
  it("swaps a verified staged DB in and keeps a pre-restore snapshot + aside wal", () => {
    const dbPath = tempDbPath();
    makeDb(dbPath, "before");
    const pending = `${dbPath}.restore-pending`;
    makeDb(pending, "after");
    writeFileSync(`${dbPath}-wal`, "dummy-wal-bytes");
    writeFileSync(`${dbPath}-shm`, "dummy-shm-bytes");

    const { log, entries } = captureLog();
    const outcome = applyPendingRestore(dbPath, log);

    expect(outcome).toBe("restored");
    expect(readMarker(dbPath)).toBe("after");
    expect(existsSync(pending)).toBe(false);
    expect(existsSync(`${dbPath}-wal`)).toBe(false);
    expect(existsSync(`${dbPath}-shm`)).toBe(false);

    const backupsDir = join(join(dbPath, ".."), "backups");
    const snapshots = readdirSync(backupsDir).filter(
      (f) => f.startsWith("hermes365-pre-restore-") && f.endsWith(".db"),
    );
    expect(snapshots).toHaveLength(1);
    const snapshot = snapshots[0] ?? "";
    expect(readMarker(join(backupsDir, snapshot))).toBe("before");
    expect(readFileSync(join(backupsDir, `${snapshot}-wal`), "utf8")).toBe("dummy-wal-bytes");

    const restored = entries.find((e) => e.event === "db.restored_at_startup");
    expect(restored?.level).toBe("info");
    expect(restored?.fields?.backupFile).toBe("restore-pending");
    expect(String(restored?.fields?.preRestoreSnapshot)).toContain("hermes365-pre-restore-");
  });

  it("rejects a staged DB whose integrity_check is not ok, deletes it, and keeps the original", () => {
    const dbPath = tempDbPath();
    makeDb(dbPath, "original");
    const pending = `${dbPath}.restore-pending`;
    // Real DB (same recipe as the marker DB plus an index + rows), then flip
    // one header-area byte so integrity_check returns a non-ok verdict row
    // instead of throwing; this exercises the rejected-corrupt branch.
    const staged = new DatabaseSync(pending);
    staged.exec("CREATE TABLE t (v TEXT)");
    staged.exec("CREATE INDEX it ON t (v)");
    const insert = staged.prepare("INSERT INTO t VALUES (?)");
    for (let i = 0; i < 50; i++) insert.run(`value-${i}-xxxxxxxxxxxxxxxxxxxx`);
    staged.close();
    const bytes = Buffer.from(readFileSync(pending));
    bytes[101] = (bytes[101] ?? 0) ^ 0xff;
    writeFileSync(pending, bytes);

    const { log, entries } = captureLog();
    const outcome = applyPendingRestore(dbPath, log);

    expect(outcome).toBe("rejected-corrupt");
    expect(existsSync(pending)).toBe(false);
    expect(readMarker(dbPath)).toBe("original");
    expect(existsSync(join(join(dbPath, ".."), "backups"))).toBe(false);
    const rejected = entries.find((e) => e.event === "db.restore_rejected_corrupt");
    expect(rejected?.level).toBe("error");
    expect(String(rejected?.fields?.verdict)).not.toBe("ok");
  });

  it("rejects an unreadable staged path, deletes it, and keeps the original DB", () => {
    const dbPath = tempDbPath();
    makeDb(dbPath, "original");
    const pending = `${dbPath}.restore-pending`;
    mkdirSync(pending, { recursive: true });
    writeFileSync(join(pending, "inner.txt"), "not a database");

    const { log, entries } = captureLog();
    const outcome = applyPendingRestore(dbPath, log);

    expect(outcome).toBe("rejected-unreadable");
    expect(readMarker(dbPath)).toBe("original");
    // Unreadable staged files are deleted (the source backup in backups/
    // remains restorable) so a bad stage cannot error-log every boot.
    expect(existsSync(pending)).toBe(false);
    const rejected = entries.find((e) => e.event === "db.restore_rejected_unreadable");
    expect(rejected?.level).toBe("error");
    expect(String(rejected?.fields?.error)).not.toBe("");
  });

  it("is a no-op when no restore is staged (and for :memory:)", () => {
    const dbPath = tempDbPath();
    makeDb(dbPath, "original");

    const { log, entries } = captureLog();
    expect(applyPendingRestore(dbPath, log)).toBe("no-op");
    expect(applyPendingRestore(":memory:", log)).toBe("no-op");

    expect(readMarker(dbPath)).toBe("original");
    expect(existsSync(join(join(dbPath, ".."), "backups"))).toBe(false);
    expect(entries).toEqual([]);
  });
});

describe("pruneBackups retention", () => {
  it("keeps the newest N backups and removes pruned files' wal sidecars", async () => {
    const { pruneBackups } = await import("../services/integration/src/backup-prune.js");
    const { utimesSync } = await import("node:fs");
    const dir = mkdtempSync(join(tmpdir(), "h365-prune-"));
    tempDirs.push(dir);
    const base = Date.parse("2026-12-01T00:00:00Z");
    for (let i = 0; i < 16; i++) {
      const f = join(dir, `hermes365-backup-${String(i).padStart(2, "0")}.db`);
      writeFileSync(f, `db-${i}`);
      const t = new Date(base + i * 1000);
      utimesSync(f, t, t);
    }
    writeFileSync(join(dir, "hermes365-backup-00.db-wal"), "orphan-wal");
    const preRestore = join(dir, "hermes365-pre-restore-2026-01-01T00-00-00-000Z.db");
    writeFileSync(preRestore, "snapshot");
    const oldest = new Date(base - 1000);
    utimesSync(preRestore, oldest, oldest);
    writeFileSync(join(dir, "hermes365-backup-15.db-wal"), "kept-wal");
    writeFileSync(join(dir, "unrelated.txt"), "keep me");

    pruneBackups(dir, 14);

    const remaining = readdirSync(dir).sort();
    expect(remaining).toHaveLength(17); // 14 kept db + kept backup-15 wal + unrelated.txt + exempt pre-restore snapshot
    expect(remaining).not.toContain("hermes365-backup-00.db");
    expect(remaining).not.toContain("hermes365-backup-01.db");
    expect(remaining).not.toContain("hermes365-backup-00.db-wal");
    expect(remaining).toContain("hermes365-backup-02.db");
    expect(remaining).toContain("hermes365-backup-15.db-wal");
    expect(remaining).toContain("unrelated.txt");
    expect(remaining).toContain("hermes365-pre-restore-2026-01-01T00-00-00-000Z.db");
  });
});
