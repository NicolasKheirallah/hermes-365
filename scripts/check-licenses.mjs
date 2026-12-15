#!/usr/bin/env node
/**
 * Deny-by-default dependency license gate: every installed package license
 * string (as reported by `pnpm licenses list --json`) must be on the
 * allowlist below, the permissive set observed in this repo's dependency
 * tree. A new license introduced by a dependency bump fails CI until a
 * human reviews it and extends the list.
 */
import { execFileSync } from "node:child_process";

const ALLOWLIST = new Set([
  "0BSD",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "BlueOak-1.0.0",
  "CC-BY-4.0",
  "ISC",
  "MIT",
  "MIT OR Apache-2.0",
  "MPL-2.0",
]);

const raw =
  process.platform === "win32"
    ? execFileSync("pnpm licenses list --json", { shell: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    : execFileSync("pnpm", ["licenses", "list", "--json"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

const groups = Object.keys(JSON.parse(raw));
const disallowed = groups.filter((g) => !ALLOWLIST.has(g));
if (disallowed.length > 0) {
  console.error(`Disallowed package license(s) introduced: ${disallowed.join(", ")}`);
  console.error("Review the new dependency license(s), then extend ALLOWLIST in scripts/check-licenses.mjs if acceptable.");
  process.exit(1);
}
console.log(`License check passed (${groups.length} license groups, all on the allowlist).`);
