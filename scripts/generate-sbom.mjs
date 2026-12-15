#!/usr/bin/env node
/**
 * Generates a CycloneDX 1.5 SBOM from `pnpm licenses list --json` output.
 * Usage: node scripts/generate-sbom.mjs [licenses.json] > sbom.cdx.json
 * Without an argument it runs `pnpm licenses list --json` itself.
 * Group keys in the pnpm output are license strings (possibly compound
 * like "MIT OR Apache-2.0"); each package version becomes one component
 * with a package-url, and SPDX license identifiers when the license string
 * is a single known identifier.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const raw =
  args[0] && args[0] !== "-"
    ? readFileSync(args[0], "utf8")
    : process.platform === "win32"
      ? execFileSync("pnpm licenses list --json", { shell: true, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 })
      : execFileSync("pnpm", ["licenses", "list", "--json"], { encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });

const groups = JSON.parse(raw);
const SPDX_SINGLE = /^[A-Za-z0-9-.+]+$/;
const components = [];

for (const [license, packages] of Object.entries(groups)) {
  if (!Array.isArray(packages)) continue;
  const licenseEntry = SPDX_SINGLE.test(license)
    ? [{ license: { id: license } }]
    : [{ expression: license }];
  for (const pkg of packages) {
    const versions = Array.isArray(pkg.versions) && pkg.versions.length > 0 ? pkg.versions : [undefined];
    for (const version of versions) {
      const component = {
        type: "library",
        name: String(pkg.name ?? "unknown"),
        licenses: licenseEntry,
        ...(version ? { version: String(version), purl: `pkg:npm/${String(pkg.name).replace("/", "%2f")}@${version}` } : {}),
        ...(pkg.homepage ? { externalReferences: [{ type: "website", url: String(pkg.homepage) }] } : {}),
      };
      components.push(component);
    }
  }
}

components.sort((a, b) => `${a.name}@${a.version ?? ""}`.localeCompare(`${b.name}@${b.version ?? ""}`));

const sbom = {
  bomFormat: "CycloneDX",
  specVersion: "1.5",
  version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    tools: [{ vendor: "Hermes 365", name: "generate-sbom", version: "1" }],
    component: { type: "application", name: "hermes365", version: "0.1.0" },
  },
  components,
};

process.stdout.write(`${JSON.stringify(sbom, null, 2)}\n`);
