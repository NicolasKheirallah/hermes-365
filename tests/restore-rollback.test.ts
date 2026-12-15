import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ failOnCall: null as number | null }));

vi.mock("node:fs", async (importOriginal) => {
  const orig = await importOriginal<typeof import("node:fs")>();
  let calls = 0;
  return {
    ...orig,
    renameSync: (src: string, dst: string) => {
      calls += 1;
      if (state.failOnCall === calls) {
        throw new Error(`injected rename failure on call ${calls}`);
      }
      return orig.renameSync(src, dst);
    },
  };
});

import { applyPendingRestore, type RestoreLog } from "../services/integration/src/restore-apply.js";

const tempDirs: string[] = [];
afterEach(() => {
  state.failOnCall = null;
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

describe("applyPendingRestore rollback on swap failure", () => {
  it("restores the original DB from the aside snapshot when the staged rename fails", () => {
    const dir = mkdtempSync(join(tmpdir(), "h365-rollback-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "hermes365.db");
    makeDb(dbPath, "original");
    const pending = `${dbPath}.restore-pending`;
    makeDb(pending, "after");
    // No -wal sidecar exists (default journal mode), so rename calls are:
    // 1 = current DB -> aside, 2 = staged -> dbPath (injected failure),
    // 3 = rollback aside -> dbPath.
    state.failOnCall = 2;

    const entries: Array<{ level: string; event: string }> = [];
    const log: RestoreLog = (level, event) => entries.push({ level, event });
    const outcome = applyPendingRestore(dbPath, log);

    expect(outcome).toBe("swap-failed");
    expect(readMarker(dbPath)).toBe("original");
    expect(existsSync(pending)).toBe(true); // staged file retained for retry
    expect(entries.some((e) => e.event === "db.restore_swap_failed")).toBe(true);
    expect(entries.some((e) => e.event === "db.restore_rolled_back")).toBe(true);
  });
});
