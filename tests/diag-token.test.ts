import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveLocalDiagToken } from "../services/integration/src/diag-token.js";

/** Audit TEST-7: diag-token generation/file contract. */
describe("resolveLocalDiagToken", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it("env token wins without touching disk", () => {
    const dir = mkdtempSync(join(tmpdir(), "h365-diagtoken-"));
    dirs.push(dir);
    const res = resolveLocalDiagToken({ dbPath: join(dir, "hermes365.db"), localDiagToken: "env-token-1234567890" });
    expect(res).toEqual({ token: "env-token-1234567890", source: "env" });
  });

  it("generates a 0600 token file once and reuses it", () => {
    const dir = mkdtempSync(join(tmpdir(), "h365-diagtoken-"));
    dirs.push(dir);
    const dbPath = join(dir, "nested", "hermes365.db");
    const first = resolveLocalDiagToken({ dbPath, localDiagToken: undefined });
    expect(first.source).toBe("generated");
    expect(first.token).toMatch(/^[0-9a-f]{64}$/);
    const file = join(dir, "nested", "local-diag-token");
    expect(readFileSync(file, "utf8").trim()).toBe(first.token);
    // POSIX mode bits are meaningless on Windows (Node reports 0o666-style
    // modes); only assert the owner-only contract where the OS honors it.
    if (process.platform !== "win32") {
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }

    const second = resolveLocalDiagToken({ dbPath, localDiagToken: undefined });
    expect(second).toEqual({ token: first.token, source: "file" });
  });
});
