#!/usr/bin/env node
/**
 * Atomic release deployer and rollback utility for Hermes 365.
 *
 * Stages a built release into ~/.hermes365/releases/<version>-<ts>,
 * atomically flips ~/.hermes365/current, restarts the launchd service,
 * verifies GET /readyz, and automatically rolls back to the previous
 * release if readiness fails.
 *
 * Usage:
 *   node scripts/deploy-release.mjs [--dry-run] [--skip-build] [--keep 5]
 *   node scripts/deploy-release.mjs --rollback
 */
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");

/** Pure helper: picks the newest release dir that is not the current target. */
export function selectRollbackTarget(releaseNames, currentName) {
  const sorted = [...releaseNames].filter(Boolean).sort().reverse();
  return sorted.find((name) => name !== currentName) ?? null;
}

/** Pure helper: returns older release names to prune, always keeping `currentName`. */
export function computePrunableReleases(releaseNames, currentName, keepCount = 5) {
  const sorted = [...releaseNames].filter(Boolean).sort().reverse();
  const kept = new Set(sorted.slice(0, Math.max(1, keepCount)));
  if (currentName) kept.add(currentName);
  return sorted.filter((name) => !kept.has(name));
}

function atomicallyPointSymlink(linkPath, targetPath) {
  const tmpLink = `${linkPath}.tmp-${process.pid}-${Date.now()}`;
  symlinkSync(targetPath, tmpLink, "dir");
  renameSync(tmpLink, linkPath);
}

async function waitForReadyz(port, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  const url = `http://127.0.0.1:${port}/readyz`;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (res.ok) return { ok: true, status: res.status };
      // 503 means integration service is up even if Hermes gateway is offline
      if (res.status === 503) {
        const body = await res.json().catch(() => ({}));
        if (body && typeof body.dbIntegrityOk === "boolean" && body.dbIntegrityOk) {
          return { ok: true, status: 503, detail: "Service up (Hermes gateway offline)" };
        }
      }
    } catch {
      /* retry until deadline */
    }
    await new Promise((r) => setTimeout(r, 750));
  }
  return { ok: false, status: 0, detail: `Timed out waiting for ${url}` };
}

function restartBackgroundService() {
  if (process.platform === "darwin") {
    const uid = process.getuid?.() ?? 501;
    execFileSync("launchctl", ["kickstart", "-k", `gui/${uid}/com.hermes365.integration`], {
      stdio: "inherit",
    });
  } else if (process.platform === "linux") {
    execFileSync("systemctl", ["--user", "restart", "hermes365-integration.service"], {
      stdio: "inherit",
    });
  } else {
    console.log("Restart the Hermes 365 Windows Scheduled Task to pick up the new release.");
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has("--dry-run");
  const skipBuild = args.has("--skip-build");
  const rollback = args.has("--rollback");
  const home = homedir();
  const baseDir = join(home, ".hermes365");
  const releasesDir = join(baseDir, "releases");
  const currentLink = join(baseDir, "current");
  const port = Number(process.env.HERMES365_PORT ?? 3978);

  const currentTarget =
    existsSync(currentLink) && lstatSync(currentLink).isSymbolicLink()
      ? basename(readlinkSync(currentLink))
      : null;

  if (rollback) {
    if (!existsSync(releasesDir)) {
      console.error("No releases directory found at", releasesDir);
      process.exit(1);
    }
    const releases = readdirSync(releasesDir);
    const target = selectRollbackTarget(releases, currentTarget);
    if (!target) {
      console.error("No previous release available to roll back to.");
      process.exit(1);
    }
    const targetPath = join(releasesDir, target);
    console.log(`Rolling back ${currentLink} -> ${targetPath}`);
    if (!dryRun) {
      atomicallyPointSymlink(currentLink, targetPath);
      restartBackgroundService();
      const check = await waitForReadyz(port);
      if (!check.ok) {
        console.error("Rollback health check failed:", check.detail);
        process.exit(1);
      }
      console.log("Rollback complete and service is healthy.");
    }
    return;
  }

  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8"));
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const releaseName = `v${pkg.version}-${stamp}`;
  const releasePath = join(releasesDir, releaseName);

  console.log(`Staging Hermes 365 release ${releaseName} -> ${releasePath}`);
  if (dryRun) {
    console.log("[dry-run] Would build, copy runtime dist + node_modules, flip symlink, restart, and verify /readyz.");
    return;
  }

  if (!skipBuild) {
    execFileSync("pnpm", ["build"], { cwd: REPO_ROOT, stdio: "inherit" });
  }

  mkdirSync(releasesDir, { recursive: true });
  mkdirSync(releasePath, { recursive: true });

  // Copy decoupled runtime config to ~/.hermes365/config.env (0600) if present in repo and not yet copied.
  const repoEnv = join(REPO_ROOT, ".env");
  const homeEnv = join(baseDir, "config.env");
  if (existsSync(repoEnv) && !existsSync(homeEnv)) {
    copyFileSync(repoEnv, homeEnv);
    chmodSync(homeEnv, 0o600);
    console.log(`Copied decoupled config to ${homeEnv} (mode 0600).`);
  }

  // Stage built artifacts required at runtime.
  for (const rel of ["package.json", "node_modules", "services/integration", "packages", "apps/web/dist"]) {
    const src = join(REPO_ROOT, rel);
    if (existsSync(src)) {
      cpSync(src, join(releasePath, rel), { recursive: true, verbatimSymlinks: true });
    }
  }

  const previousPath = currentTarget ? join(releasesDir, currentTarget) : null;
  atomicallyPointSymlink(currentLink, releasePath);
  console.log(`Activated release ${releaseName}. Restarting background service...`);

  try {
    restartBackgroundService();
  } catch (err) {
    console.warn("Could not automatically restart background service:", err instanceof Error ? err.message : String(err));
  }

  const health = await waitForReadyz(port);
  if (!health.ok) {
    console.error(`Readiness check failed (${health.detail}).`);
    if (previousPath && existsSync(previousPath)) {
      console.error(`Rolling back to previous release ${basename(previousPath)}...`);
      atomicallyPointSymlink(currentLink, previousPath);
      try {
        restartBackgroundService();
      } catch {
        /* best effort */
      }
    }
    process.exit(1);
  }

  // Prune old releases beyond keep count.
  const allReleases = readdirSync(releasesDir);
  for (const old of computePrunableReleases(allReleases, releaseName, 5)) {
    rmSync(join(releasesDir, old), { recursive: true, force: true });
  }
  console.log(`Release ${releaseName} is live and healthy (${health.detail ?? `HTTP ${health.status}`}).`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
