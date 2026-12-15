#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const required = ["TEAMS_APP_ID", "BOT_APP_ID", "ENTRA_CLIENT_ID", "PUBLIC_DOMAIN"];
const missing = required.filter((key) => !process.env[key]?.trim());

if (missing.length > 0) {
  console.error(`Missing required environment variables: ${missing.join(", ")}`);
  console.error("Example: TEAMS_APP_ID=... BOT_APP_ID=... ENTRA_CLIENT_ID=... PUBLIC_DOMAIN=mac.tailnet.ts.net pnpm package:teams");
  process.exit(1);
}

const templatePath = resolve("apps/teams/manifest.template.json");
const outDir = resolve("apps/teams/build");
const outPath = resolve(outDir, "manifest.json");
const zipPath = resolve("apps/teams/hermes365-teams-app.zip");

let raw = readFileSync(templatePath, "utf8");
for (const key of required) {
  raw = raw.replaceAll(`\${${key}}`, process.env[key].trim());
}

const parsed = JSON.parse(raw);
if (raw.includes("${")) {
  console.error("Error: Unexpanded placeholder detected in rendered manifest.");
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(outPath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");

for (const icon of ["color.png", "outline.png"]) {
  const src = resolve("apps/teams", icon);
  if (!existsSync(src)) {
    // Fail closed (audit OPS-2): the zip unconditionally includes both
    // icons; a missing icon previously produced a silently broken package.
    console.error(`Missing required Teams icon: ${src}`);
    process.exit(1);
  }
  copyFileSync(src, resolve(outDir, icon));
}

if (existsSync(zipPath)) {
  rmSync(zipPath, { force: true });
}

try {
  if (process.platform === "win32") {
    execFileSync("powershell.exe", [
      "-NoProfile",
      "-Command",
      `Compress-Archive -Path '${outPath}','${resolve(outDir, "color.png")}','${resolve(outDir, "outline.png")}' -DestinationPath '${zipPath}' -Force`,
    ]);
  } else {
    execFileSync("zip", [
      "-j",
      "-q",
      zipPath,
      outPath,
      resolve(outDir, "color.png"),
      resolve(outDir, "outline.png"),
    ]);
  }
  if (!existsSync(zipPath)) {
    throw new Error(`zip command reported success but ${zipPath} was not created`);
  }
  console.log(`Built sideload-ready Teams package (Manifest v${parsed.manifestVersion}): ${zipPath}`);
} catch (err) {
  // Fail closed (audit OPS-2): callers (setup wizard) must not report
  // "package built" for an artifact that does not exist.
  console.error(
    `Teams packaging failed: ${err instanceof Error ? err.message : String(err)}. ` +
      `Rendered manifest + icons in ${outDir}; install a zip tool (or PowerShell Compress-Archive on Windows) and re-run.`,
  );
  process.exit(1);
}
