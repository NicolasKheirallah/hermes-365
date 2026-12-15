import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { IntegrationConfig } from "./config.js";

/**
 * Diagnostics token: explicit env wins; otherwise a persistent owner-only
 * token file next to the database (read by the macOS companion).
 * Extracted from index.ts main() so the generation/file contract is
 * unit-testable (audit TEST-7).
 */
export function resolveLocalDiagToken(config: Pick<IntegrationConfig, "dbPath" | "localDiagToken">): {
  token: string;
  source: "env" | "file" | "generated";
} {
  if (config.localDiagToken) return { token: config.localDiagToken, source: "env" };
  const dir = dirname(config.dbPath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "local-diag-token");
  try {
    const existing = readFileSync(file, "utf8").trim();
    if (existing.length >= 16) return { token: existing, source: "file" };
  } catch {
    // No token file yet; generate one below.
  }
  const token = randomBytes(32).toString("hex");
  writeFileSync(file, `${token}\n`, { mode: 0o600 });
  return { token, source: "generated" };
}
