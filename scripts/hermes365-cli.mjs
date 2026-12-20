#!/usr/bin/env node
/**
 * Unified local operator CLI for Hermes 365.
 *
 * Run via `pnpm hermes365 <cmd>` or install a global shim with:
 *   node scripts/hermes365-cli.mjs install-cli
 *
 * Commands:
 *   status           Show Integration Service, Hermes Gateway, and Tailscale Funnel status
 *   start|stop|restart  Manage the background launchd/systemd service
 *   logs [-f]        View or follow launchd integration logs
 *   pause|resume     Pause or resume Hermes dispatch via loopback diag API
 *   restart-gateway  Restart the local Hermes gateway via loopback diag API
 *   doctor           Check prerequisites, config, launchd, newsyslog, and /readyz
 *   deploy|update    Run atomic release deployment (supports --rollback, --dry-run)
 *   open             Open the local Hermes 365 Workspace in the browser
 *   install-cli      Symlink `hermes365` into ~/.local/bin/hermes365
 */
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, "..");
const HOME = homedir();
const PORT = Number(process.env.HERMES365_PORT ?? 3978);
const DIAG_PORT = Number(process.env.HERMES365_LOCAL_DIAG_PORT ?? 3979);
const PLIST_PATH = join(HOME, "Library", "LaunchAgents", "com.hermes365.integration.plist");

function readDiagToken() {
  if (process.env.HERMES365_LOCAL_DIAG_TOKEN) return process.env.HERMES365_LOCAL_DIAG_TOKEN.trim();
  const tokenPath = join(HOME, ".hermes365", "local-diag-token");
  if (!existsSync(tokenPath)) return null;
  return readFileSync(tokenPath, "utf8").trim() || null;
}

async function diagRequest(path, method = "GET") {
  const token = readDiagToken();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(`http://127.0.0.1:${DIAG_PORT}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    signal: AbortSignal.timeout(5_000),
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, body };
}

function runCmd(bin, args, opts = {}) {
  return execFileSync(bin, args, { encoding: "utf8", stdio: opts.stdio ?? "pipe" });
}

async function cmdStatus() {
  console.log("Hermes 365 Local Status");
  console.log("───────────────────────");
  try {
    const diag = await diagRequest("/local/diagnostics");
    if (diag.ok) {
      const d = diag.body;
      console.log(`Integration Service : Running (127.0.0.1:${PORT})`);
      console.log(
        `Hermes Gateway      : ${d.hermes?.gatewayReachable ? `Connected (${d.hermes?.hermesVersion ?? "ok"})` : "Offline"}`,
      );
      console.log(
        `Tunnel              : ${d.tunnel?.provider ?? "none"} (${d.tunnel?.connected ? "connected" : "disconnected"})${d.tunnel?.publicUrl ? ` · ${d.tunnel.publicUrl}` : ""}`,
      );
      console.log(`Agents              : ${d.discoveredAgentsCount?.value ?? "—"}`);
      console.log(`Active Runs         : ${d.activeRunsCount?.value ?? "—"}`);
      console.log(`Pending Approvals   : ${d.pendingApprovalsCount?.value ?? "—"}`);
    } else {
      console.log(`Integration Service : Responded HTTP ${diag.status} (check ~/.hermes365/local-diag-token)`);
    }
  } catch {
    console.log(`Integration Service : Offline (127.0.0.1:${DIAG_PORT} unreachable)`);
  }

  try {
    const funnel = runCmd("tailscale", ["funnel", "status"]).trim();
    console.log(`Tailscale Funnel    : ${funnel.includes("(Funnel on)") ? "Active" : "Configured/Idle"}`);
  } catch {
    console.log("Tailscale Funnel    : Not detected on PATH or inactive");
  }
}

function cmdLifecycle(action) {
  if (process.platform === "darwin") {
    const uid = process.getuid?.() ?? 501;
    const domain = `gui/${uid}`;
    const label = `${domain}/com.hermes365.integration`;
    if (action === "start") {
      runCmd("launchctl", ["bootstrap", domain, PLIST_PATH], { stdio: "inherit" });
    } else if (action === "stop") {
      runCmd("launchctl", ["bootout", label], { stdio: "inherit" });
    } else if (action === "restart") {
      runCmd("launchctl", ["kickstart", "-k", label], { stdio: "inherit" });
    }
    console.log(`launchd ${action} completed.`);
    return;
  }
  if (process.platform === "linux") {
    runCmd("systemctl", ["--user", action, "hermes365-integration.service"], { stdio: "inherit" });
    return;
  }
  console.error(`Unsupported platform for automated lifecycle control: ${process.platform}`);
  process.exit(1);
}

function cmdLogs(extraArgs) {
  const follow = extraArgs.includes("-f") || extraArgs.includes("--follow");
  const stdoutLog = join(HOME, ".hermes365", "logs", "integration.stdout.log");
  const stderrLog = join(HOME, ".hermes365", "logs", "integration.stderr.log");
  const files = [stdoutLog, stderrLog].filter((f) => existsSync(f));
  if (files.length === 0) {
    console.log("No log files found under ~/.hermes365/logs/.");
    return;
  }
  const tailArgs = follow ? ["-n", "50", "-f", ...files] : ["-n", "80", ...files];
  const child = spawn("tail", tailArgs, { stdio: "inherit" });
  child.on("exit", (code) => process.exit(code ?? 0));
}

async function cmdLocalSystemAction(action) {
  const res = await diagRequest(`/local/system/${action}`, "POST");
  if (!res.ok) {
    console.error(`Failed (${res.status}):`, res.body?.error ?? "Unknown error");
    process.exit(1);
  }
  console.log(`System action '${action}' succeeded.`);
}

async function cmdDoctor() {
  const checks = [
    ["Node.js", () => process.version],
    ["Repo .env or ~/.hermes365/config.env", () => (existsSync(join(HOME, ".hermes365", "config.env")) || existsSync(join(REPO_ROOT, ".env")) ? "present" : "missing")],
    ["launchd plist", () => (process.platform === "darwin" ? (existsSync(PLIST_PATH) ? "installed" : "missing") : "n/a")],
    ["newsyslog rotation", () => (process.platform === "darwin" ? (existsSync("/etc/newsyslog.d/com.hermes365.conf") ? "installed" : "not installed (see infrastructure/launchd/com.hermes365.newsyslog.conf.template)") : "n/a")],
    ["Hermes CLI", () => runCmd("hermes", ["--version"]).trim()],
    ["Tailscale CLI", () => runCmd("tailscale", ["version"]).split("\n")[0].trim()],
  ];
  for (const [label, fn] of checks) {
    try {
      console.log(`[ok]   ${label}: ${fn()}`);
    } catch {
      console.log(`[warn] ${label}: unavailable`);
    }
  }
  await cmdStatus();
}

function cmdInstallCli() {
  const binDir = join(HOME, ".local", "bin");
  mkdirSync(binDir, { recursive: true });
  chmodSync(__filename, 0o755);
  const link = join(binDir, "hermes365");
  if (existsSync(link)) unlinkSync(link);
  symlinkSync(__filename, link);
  console.log(`Installed CLI shim at ${link}`);
  console.log('Ensure ~/.local/bin is in your PATH (e.g. export PATH="$HOME/.local/bin:$PATH").');
}

function cmdOpen() {
  const url = `http://127.0.0.1:${PORT}/app/`;
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  spawn(opener, [url], { stdio: "ignore", detached: true }).unref();
  console.log(`Opened ${url}`);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case "status":
      await cmdStatus();
      break;
    case "start":
    case "stop":
    case "restart":
      cmdLifecycle(cmd);
      break;
    case "logs":
      cmdLogs(rest);
      break;
    case "pause":
    case "resume":
    case "restart-gateway":
      await cmdLocalSystemAction(cmd);
      break;
    case "doctor":
      await cmdDoctor();
      break;
    case "deploy":
    case "update":
      execFileSync(process.execPath, [join(__dirname, "deploy-release.mjs"), ...rest], { stdio: "inherit" });
      break;
    case "open":
      cmdOpen();
      break;
    case "install-cli":
      cmdInstallCli();
      break;
    default:
      console.log(
        [
          "Hermes 365 Local CLI",
          "Usage: hermes365 <command>",
          "",
          "Commands:",
          "  status            Check Integration Service, Hermes Gateway, and Tailscale Funnel",
          "  start|stop|restart  Control the background service (launchd/systemd)",
          "  logs [-f]         Tail integration service logs",
          "  pause|resume      Emergency pause/resume Hermes dispatch",
          "  restart-gateway   Restart the local Hermes gateway",
          "  doctor            Run local health and configuration diagnostics",
          "  deploy|update     Atomic release build + symlink flip + /readyz rollback (--rollback, --dry-run)",
          "  open              Open the local Workspace in your browser",
          "  install-cli       Symlink `hermes365` into ~/.local/bin/hermes365",
        ].join("\n"),
      );
      process.exit(cmd ? 1 : 0);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
