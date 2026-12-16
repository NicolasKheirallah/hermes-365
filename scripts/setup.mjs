#!/usr/bin/env node
/**
 * Hermes 365 interactive setup wizard.
 *
 * One command replaces the manual install flow in docs/INSTALLATION.md +
 * docs/SETUP.md: prerequisite checks (with guided installs), Hermes gateway
 * API-server wiring (key generation + per-profile sync), Tailscale Funnel,
 * Entra ID app + Azure Bot F0 provisioning via Azure CLI, .env generation,
 * build, background-service installation, Teams package build, and live
 * verification. Re-running is safe: every stage detects existing state and
 * becomes a no-op verify.
 *
 * The only steps that still need a human (by design):
 *   - browser sign-ins (`az login`, Tailscale login/Funnel approval)
 *   - uploading the Teams app zip in the Teams UI (file picker)
 *
 * Usage:
 *   node scripts/setup.mjs [--yes] [--dry-run] [--mode full|existing|loopback]
 *                          [--only <stage>] [--skip <stage,...>] [--force]
 *                          [--env-path <path>] [--home <path>] [--help]
 *
 * The env flag is --env-path (not Node's own --env-file, which Node
 * pre-parses from anywhere in argv and would exit before we even start).
 *
 * --dry-run mutates nothing (read-only detection only). --yes never prompts
 * and uses auto-detected values. Secrets are never printed; prompts for
 * pasted secrets are hidden on a TTY.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import {
  buildEntraPatchBodies,
  buildUninstallPlan,
  deriveTailscaleDomain,
  funnelStatusShowsPort,
  isPlaceholderValue,
  isRealGuid,
  maskSecret,
  OPTIONAL_GRAPH_PERMISSIONS,
  paint,
  parseEnvText,
  pickDefaultChiefOfStaff,
  renderLaunchdPlist,
  shouldColorize,
  upsertEnvText,
  validateWizardConfig,
  versionAtLeast,
} from "./deploy/lib.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PLACEHOLDER_GUID = "00000000-0000-0000-0000-000000000000";
const PRIMARY_PORT = 3978;
const DIAG_PORT = 3979;
const STAGES = [
  "tools",
  "mode",
  "hermes",
  "tunnel",
  "azure",
  "config",
  "build",
  "verify",
];
const STAGE_TITLES = {
  tools: "Tools & prerequisites",
  mode: "Deployment mode",
  hermes: "Hermes gateway (API server key sync)",
  tunnel: "Public URL (Tailscale Funnel)",
  azure: "Microsoft Entra + Azure Bot (Azure CLI)",
  config: "Configuration (.env)",
  build: "Build, background service & Teams package",
  verify: "Verify & next steps",
};

// ── args ────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const out = {
    yes: false,
    dryRun: false,
    mode: null,
    only: null,
    skip: new Set(),
    force: false,
    envFile: null,
    home: null,
    help: false,
    uninstall: false,
    purgeData: false,
    publicDomain: null,
    tunnelProvider: null,
    region: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--yes" || a === "-y") out.yes = true;
    else if (a === "--dry-run" || a === "-n") out.dryRun = true;
    else if (a === "--force") out.force = true;
    else if (a === "--uninstall") out.uninstall = true;
    else if (a === "--purge-data") out.purgeData = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--mode") out.mode = argv[++i];
    else if (a === "--only") out.only = String(argv[++i] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--skip") {
      for (const s of String(argv[++i] ?? "").split(",")) if (s.trim()) out.skip.add(s.trim());
    } else if (a === "--env-path") out.envFile = argv[++i];
    else if (a === "--home") out.home = argv[++i];
    else if (a === "--public-domain") out.publicDomain = argv[++i];
    else if (a === "--tunnel-provider") out.tunnelProvider = argv[++i];
    else if (a === "--region") out.region = argv[++i];
    else if (a.startsWith("--mode=")) out.mode = a.slice("--mode=".length);
    else if (a.startsWith("--only=")) out.only = a.slice("--only=".length).split(",").filter(Boolean);
    else if (a.startsWith("--skip=")) {
      for (const s of a.slice("--skip=".length).split(",")) if (s) out.skip.add(s);
    } else if (a.startsWith("--env-path=")) out.envFile = a.slice("--env-path=".length);
    else if (a.startsWith("--public-domain=")) out.publicDomain = a.slice("--public-domain=".length);
    else if (a.startsWith("--tunnel-provider=")) out.tunnelProvider = a.slice("--tunnel-provider=".length);
    else if (a.startsWith("--region=")) out.region = a.slice("--region=".length);
    else if (a === "--") { /* separator before user args (pnpm style): ignore */ }
    else if (a.startsWith("--home=")) out.home = a.slice("--home=".length);
    else {
      console.error(`Unknown argument: ${a}\n`);
      out.help = true;
    }
  }
  if (out.mode && !["full", "existing", "loopback"].includes(out.mode)) {
    console.error(`Invalid --mode "${out.mode}" (expected full | existing | loopback)`);
    process.exit(2);
  }
  if (out.tunnelProvider && !["tailscale", "cloudflare", "devtunnel"].includes(out.tunnelProvider)) {
    console.error(`Invalid --tunnel-provider "${out.tunnelProvider}" (expected tailscale | cloudflare | devtunnel)`);
    process.exit(2);
  }
  if (out.publicDomain) {
    out.publicDomain = out.publicDomain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
    if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(out.publicDomain) || !out.publicDomain.includes(".")) {
      console.error(`Invalid --public-domain "${out.publicDomain}" (expected a hostname like mac.tailnet.ts.net)`);
      process.exit(2);
    }
  }
  if (out.region && !/^[a-z0-9-]+$/i.test(out.region)) {
    console.error(`Invalid --region "${out.region}" (expected an Azure region like westeurope)`);
    process.exit(2);
  }
  const stageId = (s) => {
    if (STAGES.includes(s)) return s;
    const n = Number.parseInt(s, 10);
    if (Number.isInteger(n) && n >= 1 && n <= STAGES.length) return STAGES[n - 1];
    return null;
  };
  if (out.only) {
    out.only = out.only.map((s) => {
      const id = stageId(s);
      if (!id) {
        console.error(`Unknown stage "${s}". Stages: ${STAGES.join(", ")}`);
        process.exit(2);
      }
      return id;
    });
  }
  out.skip = new Set([...out.skip].map((s) => stageId(s) ?? s).filter((s) => STAGES.includes(s)));
  return out;
}

const HELP = `Hermes 365 setup wizard: interactive, idempotent deployment.

Usage: node scripts/setup.mjs [options]   (also: pnpm setup)

Options:
  --yes             Never prompt; use auto-detected values (browser sign-ins may still open)
  --dry-run         Show the plan with live detection; change nothing on disk or in Azure
  --mode <mode>     full | existing | loopback (default: auto-detect)
                    full     = Tailscale Funnel + Entra/Bot + Teams package + service
                    existing = reuse Entra/Bot ids already in .env, rebuild & reinstall
                    loopback = local-only dev (no tunnel, no Azure, placeholder ids)
  --only <stage>    Run only stage(s): ${STAGES.join(", ")} (or numbers 1-8)
  --skip <stage>    Skip stage(s), comma-separated
  --force           Rebuild/reinstall even when detection says already done
  --public-domain <host>  Public hostname to use (skips detection default)
  --tunnel-provider <p> tailscale | cloudflare | devtunnel (default: detect/ask)
  --region <azure-region> Region when creating the Azure resource group (default: westeurope)
  --env-path <path> .env location (default: <repo>/.env)
  --home <path>     Home dir for ~/.hermes + ~/.hermes365 detection (tests/tooling)
  --uninstall       Remove the background service + tunnel (data kept by default)
  --purge-data      With --uninstall: also delete ~/.hermes365 (database/backups)
  --help            This text

Re-running is safe: completed stages detect existing state and verify instead
of redoing work. The only manual steps left are browser sign-ins and
uploading the generated Teams zip in Teams.

Stages:
${STAGES.map((s, i) => `  ${i + 1}. ${s.padEnd(8)} ${STAGE_TITLES[s]}`).join("\n")}
`;

// ── tiny output helpers ─────────────────────────────────────────────────

const isTTY = Boolean(process.stdin.isTTY && process.stdout.isTTY);
const COLOR = shouldColorize({ isTTY: Boolean(process.stdout.isTTY), env: process.env });
function line(s = "") {
  console.log(s);
}
function say(s) {
  console.log(`  ${s}`);
}
function ok(s) {
  console.log(`  ${paint("✓", "ok", COLOR)} ${s}`);
}
function warn(s) {
  console.log(`  ${paint("⚠", "warn", COLOR)} ${s}`);
}
function step(s) {
  console.log(`  ${paint("▸", "stage", COLOR)} ${s}`);
}
function stageLine(idx, total, title) {
  console.log(paint(`▸ Stage ${idx}/${total} · ${title}`, "stage", COLOR));
}
function failLine(s) {
  console.log(paint(`✗ ${s}`, "error", COLOR));
}

// ── prompter ────────────────────────────────────────────────────────────

class Prompter {
  constructor({ autoYes }) {
    this.autoYes = autoYes;
    this.rl = autoYes ? null : createInterface({ input: process.stdin, output: process.stdout });
  }
  close() {
    this.rl?.close();
  }
  async ask(label, { defaultValue = "", validate = null } = {}) {
    if (this.autoYes) {
      if (defaultValue) say(`${label} → ${defaultValue} (auto)`);
      return defaultValue;
    }
    for (;;) {
      const suffix = defaultValue ? ` [${defaultValue}]` : "";
      const answer = (await this.rl.question(`  ${label}${suffix}: `)).trim();
      const value = answer || defaultValue;
      if (validate && !validate(value)) continue;
      return value;
    }
  }
  async askSecret(label, { defaultValue = "" } = {}) {
    const maskedDefault = defaultValue ? " (Enter keeps current)" : "";
    if (this.autoYes || !process.stdin.isTTY) {
      if (defaultValue) {
        say(`${label}: keeping existing value ${maskSecret(defaultValue)} (auto)`);
        return defaultValue;
      }
      return this.autoYes ? "" : this.ask(label);
    }
    this.rl?.pause();
    return new Promise((resolvePromise) => {
      process.stdout.write(`  ${label}${maskedDefault}: `);
      let buf = "";
      const cleanup = () => {
        process.stdin.off("data", onData);
        process.stdin.setRawMode?.(false);
        process.stdin.pause();
        this.rl?.resume();
      };
      const onData = (chunk) => {
        for (const ch of chunk.toString("utf8")) {
          if (ch === "\r" || ch === "\n") {
            cleanup();
            process.stdout.write("\n");
            resolvePromise(buf || defaultValue);
            return;
          }
          if (ch === "\x03") {
            cleanup();
            process.exit(130);
          }
          if (ch === "\x7f" || ch === "\b") buf = buf.slice(0, -1);
          else if (ch >= " ") buf += ch;
        }
      };
      process.stdin.setRawMode?.(true);
      process.stdin.resume();
      process.stdin.on("data", onData);
    });
  }
  async confirm(label, { defaultYes = false } = {}) {
    if (this.autoYes) {
      say(`${label} → ${defaultYes ? "yes" : "no"} (auto)`);
      return defaultYes;
    }
    const suffix = defaultYes ? "[Y/n]" : "[y/N]";
    for (;;) {
      const answer = (await this.rl.question(`  ${label} ${suffix} `)).trim().toLowerCase();
      if (!answer) return defaultYes;
      if (["y", "yes"].includes(answer)) return true;
      if (["n", "no"].includes(answer)) return false;
      say("Please answer y or n.");
    }
  }
  async select(label, choices, defaultIndex = 0) {
    if (this.autoYes) {
      const pick = choices[defaultIndex];
      say(`${label} → ${pick.label} (auto)`);
      return pick.value;
    }
    line(`  ${label}`);
    choices.forEach((c, i) => {
      line(`    ${i + 1}) ${c.label}${c.hint ? `: ${c.hint}` : ""}${i === defaultIndex ? "  (default)" : ""}`);
    });
    for (;;) {
      const answer = (await this.rl.question("  Pick a number: ")).trim();
      if (!answer) return choices[defaultIndex].value;
      const n = Number.parseInt(answer, 10);
      if (Number.isInteger(n) && n >= 1 && n <= choices.length) return choices[n - 1].value;
      say(`Please pick 1-${choices.length}, or press Enter for the default.`);
    }
  }
}

// ── process helpers ─────────────────────────────────────────────────────

function execCapture(ctx, cmd, args, { timeoutMs = 30000, env = null, readOnly = false } = {}) {
  if (ctx.dryRun && !readOnly) {
    const flat = `${cmd} ${args.join(" ")}`;
    step(`[dry-run] would run: ${flat.length > 220 ? `${flat.slice(0, 217)}…` : flat}`);
    return { status: 0, stdout: "", stderr: "", dryRun: true };
  }
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    timeout: timeoutMs,
    cwd: REPO_ROOT,
    env: env ? { ...process.env, ...env } : process.env,
    maxBuffer: 8 * 1024 * 1024,
  });
  return {
    status: res.status ?? -1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
    error: res.error,
  };
}

function execInherit(ctx, cmd, args, { timeoutMs = 600000, label = null } = {}) {
  if (ctx.dryRun) {
    step(`[dry-run] would run interactively: ${label ?? `${cmd} ${args.join(" ")}`}`);
    return { status: 0 };
  }
  if (label) step(label);
  const res = spawnSync(cmd, args, {
    stdio: "inherit",
    timeout: timeoutMs,
    cwd: REPO_ROOT,
  });
  return { status: res.status ?? -1, error: res.error };
}

function openUrl(ctx, url) {
  if (ctx.dryRun || ctx.args.yes) return;
  try {
    const [cmd, args] =
      process.platform === "darwin"
        ? ["open", [url]]
        : process.platform === "win32"
          ? ["cmd", ["/c", "start", "", url]]
          : ["xdg-open", [url]];
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.unref();
  } catch {
    say(`Open this in your browser: ${url}`);
  }
}

function probeTool(cmd, args = ["--version"]) {
  const res = spawnSync(cmd, args, { encoding: "utf8", timeout: 15000 });
  if (res.error || res.status !== 0) return { ok: false, version: null, raw: "" };
  const raw = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  const m = /(\d+\.\d+(?:\.\d+)?)/.exec(raw);
  return { ok: true, version: m ? m[1] : null, raw: raw.trim().split(/\r?\n/)[0] ?? "" };
}

async function fetchText(url, { timeoutMs = 4000, headers = {} } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal, redirect: "follow" });
    const text = await res.text();
    return { status: res.status, text };
  } catch {
    return { status: 0, text: "" };
  } finally {
    clearTimeout(timer);
  }
}

// ── context ─────────────────────────────────────────────────────────────

function buildContext(args) {
  const home = args.home ? resolve(args.home) : homedir();
  const envFile = args.envFile ? resolve(args.envFile) : join(REPO_ROOT, ".env");
  const env = existsSync(envFile) ? parseEnvText(readFileSync(envFile, "utf8")) : new Map();
  const autoYes = args.yes || args.dryRun || !isTTY;
  return {
    args,
    home,
    envFile,
    env,
    mode: args.mode ?? null,
    dryRun: args.dryRun,
    force: args.force,
    prompter: new Prompter({ autoYes }),
    written: [],
    warnings: [],
    hermesHome: null,
    domain: null,
    appId: null,
    botAppId: null,
    chief: null,
    hermesKey: null,
  };
}

function getEnv(ctx, key) {
  return (ctx.env.get(key) ?? "").trim();
}

function setEnv(ctx, key, value, { secret = false } = {}) {
  const v = String(value);
  const existing = ctx.env.get(key) ?? "";
  if (existing === v) return false;
  ctx.env.set(key, v);
  ctx.written.push(key);
  if (ctx.dryRun) {
    say(`[dry-run] would set ${key}=${secret ? maskSecret(v) : v} in ${ctx.envFile}`);
    return true;
  }
  const text = existsSync(ctx.envFile) ? readFileSync(ctx.envFile, "utf8") : "";
  writeFileSync(ctx.envFile, upsertEnvText(text, key, v), { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(ctx.envFile, 0o600);
  } catch {
    // Windows: POSIX modes are best-effort.
  }
  ok(`wrote ${key}=${secret ? maskSecret(v) : v}`);
  return true;
}

function backupFile(ctx, path, backupRoot, label) {
  if (ctx.dryRun || !existsSync(path)) return;
  mkdirSync(backupRoot, { recursive: true, mode: 0o700 });
  const base = label.replaceAll("/", "_");
  writeFileSync(join(backupRoot, base), readFileSync(path), { mode: 0o600 });
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function autoDetectMode(ctx) {
  if (isRealGuid(getEnv(ctx, "ENTRA_CLIENT_ID")) && isRealGuid(getEnv(ctx, "BOT_APP_ID"))) return "existing";
  return "full";
}

function hermesHomeOf(ctx) {
  const configured = getEnv(ctx, "HERMES_HOME");
  if (configured && !isPlaceholderValue(configured)) return configured;
  return join(ctx.home, ".hermes");
}

function dbPathOf(ctx) {
  const configured = getEnv(ctx, "HERMES365_DB_PATH");
  if (configured && !isPlaceholderValue(configured)) return configured;
  return join(ctx.home, ".hermes365", "hermes365.db");
}

function portOf(ctx) {
  const n = Number.parseInt(getEnv(ctx, "HERMES365_PORT") || String(PRIMARY_PORT), 10);
  return Number.isInteger(n) && n > 0 ? n : PRIMARY_PORT;
}

// ── stage 1: tools ──────────────────────────────────────────────────────

async function stageTools(ctx) {
  const rows = [];
  const probes = {
    node: { version: process.version.replace(/^v/, ""), ok: versionAtLeast(process.version.replace(/^v/, ""), "22.13.0"), need: "22.13+" },
    pnpm: probeTool("pnpm"),
    hermes: probeTool("hermes", ["--version"]),
    az: probeTool("az", ["version", "--output", "json"]),
    tailscale: probeTool("tailscale", ["version"]),
    git: probeTool("git"),
  };
  // az --output json: first semver is azure-cli version; refine via JSON.
  if (probes.az.ok) {
    try {
      const j = JSON.parse(spawnSync("az", ["version", "--output", "json"], { encoding: "utf8", timeout: 15000 }).stdout);
      if (j?.["azure-cli"]) probes.az.version = j["azure-cli"];
    } catch {
      // probeTool fallback version stands
    }
  }
  const checks = [
    ["node", "Node.js ≥ 22.13", probes.node.ok],
    ["pnpm", "pnpm ≥ 10", probes.pnpm.ok && (!probes.pnpm.version || versionAtLeast(probes.pnpm.version, "10"))],
    ["hermes", "Hermes Agent ≥ 0.23.1", probes.hermes.ok && (!probes.hermes.version || versionAtLeast(probes.hermes.version, "0.23.1"))],
    ["az", "Azure CLI (az)", probes.az.ok],
    ["tailscale", "Tailscale CLI", probes.tailscale.ok],
    ["git", "Git", probes.git.ok],
  ];
  for (const [name, label, passed] of checks) {
    const p = probes[name];
    line(`  ${passed ? "✓" : "✗"} ${label.padEnd(24)} ${p.ok ? (p.version ?? "found") : "missing"}`);
    rows.push({ name, label, passed });
  }
  if (!probes.node.ok) {
    throw new Error(`Node.js ${process.version} is too old (need ≥ 22.13). Install Node 22 LTS, then re-run.`);
  }

  const installHints = {
    pnpm: {
      darwin: [["npm", ["install", "-g", "pnpm@10.34.10"]]],
      win32: [["npm", ["install", "-g", "pnpm@10.34.10"]]],
      linux: [["npm", ["install", "-g", "pnpm@10.34.10"]]],
    },
    az: {
      darwin: [["brew", ["install", "azure-cli"]]],
      win32: [["winget", ["install", "--id", "Microsoft.AzureCLI", "-e", "--accept-package-agreements", "--accept-source-agreements"]]],
      linux: [],
    },
    tailscale: {
      darwin: [["brew", ["install", "--cask", "tailscale"]]],
      win32: [["winget", ["install", "--id", "Tailscale.Tailscale", "-e", "--accept-package-agreements", "--accept-source-agreements"]]],
      linux: [],
    },
    hermes: { darwin: [], win32: [], linux: [] },
  };
  const manualHint = {
    pnpm: "run: npm install -g pnpm@10.34.10",
    az: process.platform === "darwin" ? "run: brew install azure-cli" : process.platform === "win32" ? "run: winget install Microsoft.AzureCLI" : "see https://learn.microsoft.com/cli/azure/install-azure-cli",
    tailscale: process.platform === "darwin" ? "run: brew install --cask tailscale (then open the app once)" : process.platform === "win32" ? "run: winget install Tailscale.Tailscale" : "see https://tailscale.com/download",
    hermes: "install Hermes Agent v0.23.1+ first (https://github.com/NousResearch/hermes-agent), then re-run",
  };

  for (const name of ["pnpm", "az", "tailscale"]) {
    if (probes[name].ok) continue;
    if (ctx.dryRun) {
      warn(`${name} missing. In a real run the wizard offers to install it (${manualHint[name]}).`);
      continue;
    }
    const commands = installHints[name][process.platform] ?? [];
    let attempted = false;
    if (commands.length > 0 && (await ctx.prompter.confirm(`Install missing "${name}" with: ${commands[0][0]} ${commands[0][1].join(" ")}?`))) {
      for (const [cmd, cmdArgs] of commands) {
        const res = execInherit(ctx, cmd, cmdArgs, { label: `Installing ${name}…` });
        attempted = res.status === 0;
        if (!attempted) break;
      }
      if (attempted) {
        const retry = probeTool(name);
        if (retry.ok) {
          ok(`${name} installed (${retry.version ?? "found"})`);
          continue;
        }
        warn(`${name} install ran but is still not on PATH. Open a new terminal, then re-run.`);
      }
    }
    if (name === "pnpm") {
      throw new Error(`pnpm is required to build Hermes 365. ${manualHint.pnpm}, then re-run (progress is kept).`);
    }
    ctx.warnings.push(`${name} missing (${manualHint[name]}); Azure/Tailscale stages will be skipped or fail with a fix hint`);
    warn(`${name} missing: ${manualHint[name]}. Continuing; affected stages will say how to fix.`);
  }
  if (!probes.hermes.ok) {
    ctx.warnings.push(`Hermes CLI not found (${manualHint.hermes})`);
    warn(`Hermes CLI not found: ${manualHint.hermes}. Continuing; gateway verify will report it.`);
  }
  if (probes.az.ok && probes.tailscale.ok) ok("All core tools present.");
}

// ── stage 2: mode ───────────────────────────────────────────────────────

async function stageMode(ctx) {
  const detected = autoDetectMode(ctx);
  if (ctx.mode) {
    say(`Mode from --mode: ${ctx.mode}`);
    return;
  }
  if (ctx.dryRun) {
    ctx.mode = detected;
    say(`[dry-run] would ask for deployment mode; auto-detected default: ${detected}`);
    return;
  }
  const hasExisting = detected === "existing";
  ctx.mode = await ctx.prompter.select(
    "How should Hermes 365 reach Microsoft Teams?",
    [
      {
        value: "full",
        label: "Full setup (recommended for a fresh install)",
        hint: "Tailscale Funnel + new Entra app & Azure Bot via Azure CLI + Teams package + background service",
      },
      {
        value: "existing",
        label: "Reuse my existing Entra/Bot configuration",
        hint: hasExisting ? "real app ids already found in .env" : "no real app ids in .env yet. Create them instead",
      },
      {
        value: "loopback",
        label: "Local only (no Teams connection)",
        hint: "skip Azure + tunnel; run the web UI on this machine only",
      },
    ],
    hasExisting ? 1 : 0
  );
  ok(`Mode: ${ctx.mode}`);
}

// ── stage 3: hermes gateway wiring ──────────────────────────────────────

function readEnvFileMap(path) {
  return existsSync(path) ? parseEnvText(readFileSync(path, "utf8")) : new Map();
}

async function stageHermes(ctx) {
  const hermesHome = hermesHomeOf(ctx);
  ctx.hermesHome = hermesHome;
  if (!existsSync(hermesHome)) {
    warn(`No Hermes home at ${hermesHome}. Skipping gateway wiring. Install Hermes v0.23.1+, then re-run.`);
    return;
  }
  const mainEnvPath = join(hermesHome, ".env");
  const mainMap = readEnvFileMap(mainEnvPath);
  const existingKey = (mainMap.get("API_SERVER_KEY") ?? "").trim();
  const repoKey = getEnv(ctx, "HERMES_API_SERVER_KEY");
  const usable = (k) => k.length >= 16 && !isPlaceholderValue(k);

  const key = usable(repoKey) ? repoKey : usable(existingKey) ? existingKey : randomBytes(32).toString("hex");
  const generated = !(usable(repoKey) || usable(existingKey));
  if (usable(repoKey) && usable(existingKey) && repoKey !== existingKey) {
    warn("Hermes API_SERVER_KEY differs from the key in .env. Syncing Hermes profiles to match .env (this rotates the gateway key; other clients must use the new key from .env).");
    if (!ctx.dryRun && !(await ctx.prompter.confirm("Rotate the Hermes gateway key to match .env?", { defaultYes: true }))) {
      throw new Error("Hermes key mismatch declined. Align API_SERVER_KEY in both files manually, then re-run.");
    }
  }
  if (generated) say(`Generated a new API server key ${maskSecret(key)} (stored in .env files, never printed in full).`);
  ctx.hermesKey = key;

  const profilesDir = join(hermesHome, "profiles");
  const profileNames = existsSync(profilesDir)
    ? readdirSync(profilesDir).filter((n) => {
        try {
          return statSync(join(profilesDir, n)).isDirectory();
        } catch {
          return false;
        }
      })
    : [];
  ctx.chief = usableChief(getEnv(ctx, "HERMES_DEFAULT_CHIEF_OF_STAFF"))
    ? getEnv(ctx, "HERMES_DEFAULT_CHIEF_OF_STAFF")
    : (pickDefaultChiefOfStaff(profileNames) ?? "chief-of-staff");

  const backupRoot = join(hermesHome, `.hermes365-backups`, stamp());
  let changed = 0;
  let unchanged = 0;

  const upsertHermesFile = (path, entries, label) => {
    const text = existsSync(path) ? readFileSync(path, "utf8") : "";
    const current = parseEnvText(text);
    const needs = entries.some(([k, v]) => current.get(k) !== v);
    if (!needs) {
      unchanged++;
      return false;
    }
    changed++;
    if (ctx.dryRun) {
      say(`[dry-run] would update ${label} (${entries.map(([k]) => k).join(", ")})`);
      return true;
    }
    backupFile(ctx, path, backupRoot, label);
    let out = text;
    for (const [k, v] of entries) out = upsertEnvText(out, k, v);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, out, { encoding: "utf8", mode: 0o600 });
    try {
      chmodSync(path, 0o600);
    } catch {
      // best effort off POSIX
    }
    return true;
  };

  upsertHermesFile(
    mainEnvPath,
    [
      ["API_SERVER_ENABLED", "true"],
      ["API_SERVER_HOST", "127.0.0.1"],
      ["API_SERVER_PORT", "8642"],
      ["API_SERVER_KEY", key],
    ],
    "main-.env"
  );
  for (const name of profileNames) {
    upsertHermesFile(join(profilesDir, name, ".env"), [["API_SERVER_KEY", key]], `profiles/${name}/.env`);
  }

  // Thin plugin deployment: standalone user plugins only load when listed
  // in plugins.enabled OF THAT PROFILE (plugins_discovery gate), so install
  // + enable per Hermes home (default home + every named profile). The
  // plugin holds no credentials; it callbacks the loopback diag endpoint.
  // Best-effort by design: a failure here never blocks gateway wiring.
  const pluginSrc = join(REPO_ROOT, "plugins", "hermes365");
  const pluginHomes = [
    { home: hermesHome, slug: undefined },
    ...profileNames.map((n) => ({ home: join(profilesDir, n), slug: n })),
  ];
  if (process.env.HERMES365_SETUP_NO_PLUGIN) {
    say("Skipping hermes365 plugin deployment (HERMES365_SETUP_NO_PLUGIN set).");
  } else if (ctx.dryRun) {
    say(
      `[dry-run] would copy plugins/hermes365 into ${pluginHomes.length} Hermes home(s) and run: hermes [-p <profile>] plugins enable hermes365`,
    );
  } else if (existsSync(join(pluginSrc, "__init__.py"))) {
    let pluginInstalled = 0;
    let pluginFailed = 0;
    for (const { home, slug } of pluginHomes) {
      try {
        const dest = join(home, "plugins", "hermes365");
        mkdirSync(join(home, "plugins"), { recursive: true });
        cpSync(pluginSrc, dest, {
          recursive: true,
          filter: (src) => !src.includes("__pycache__") && !src.endsWith(".pyc"),
        });
      } catch (err) {
        pluginFailed++;
        warn(`Could not copy the hermes365 plugin into ${home}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      // Explicit -p (including "default") so a sticky active_profile cannot
      // redirect the enable to the wrong profile; never grant tool overrides.
      const args = ["-p", slug ?? "default", "plugins", "enable", "--no-allow-tool-override", "hermes365"];
      const res = execCapture(ctx, "hermes", args, { timeoutMs: 30_000 });
      if (res.status === 0) pluginInstalled++;
      else {
        pluginFailed++;
        warn(`"hermes ${args.join(" ")}" exited ${res.status}; enable the hermes365 plugin in this profile manually.`);
      }
    }
    if (pluginInstalled > 0) {
      ok(`Hermes 365 plugin installed and enabled in ${pluginInstalled} Hermes home(s)${pluginFailed ? ` (${pluginFailed} failed — see warnings)` : ""}.`);
    } else {
      warn("Hermes 365 plugin could not be enabled in any profile; Teams kanban updates will fall back to polling.");
    }
  } else {
    warn(`Hermes 365 plugin source not found at ${pluginSrc}; skipping plugin deployment.`);
  }

  setEnv(ctx, "HERMES_HOME", hermesHome);
  setEnv(ctx, "HERMES_API_SERVER_KEY", key, { secret: true });
  if (!getEnv(ctx, "HERMES_GATEWAY_URL") || isPlaceholderValue(getEnv(ctx, "HERMES_GATEWAY_URL"))) {
    setEnv(ctx, "HERMES_GATEWAY_URL", "http://127.0.0.1:8642");
  }
  setEnv(ctx, "HERMES_DEFAULT_CHIEF_OF_STAFF", ctx.chief);

  if (profileNames.length > 0) {
    ok(`Hermes profiles: ${profileNames.length} found, ${changed} file(s) updated, ${unchanged} already correct${ctx.dryRun ? " (dry-run)" : ""}.`);
  } else {
    say("No Hermes profiles directory found; only the main Hermes .env was wired.");
  }
  if (changed > 0 && !ctx.dryRun) {
    say("Backups of every changed Hermes .env are under ~/.hermes/.hermes365-backups/<timestamp>/. (0600)");
    const hermes = probeTool("hermes", ["--version"]);
    if (process.env.HERMES365_SETUP_NO_GATEWAY_RESTART) {
      warn("HERMES365_SETUP_NO_GATEWAY_RESTART is set. Skipping gateway restart (restart it yourself to pick up the key).");
    } else if (hermes.ok && (await ctx.prompter.confirm("Restart the Hermes gateway now so it picks up the key?", { defaultYes: true }))) {
      const res = execCapture(ctx, "hermes", ["gateway", "restart"], { timeoutMs: 90000 });
      if (res.status === 0) ok("Hermes gateway restarted.");
      else warn(`"hermes gateway restart" exited ${res.status}. Run it manually, then verify in the last stage.`);
    } else if (!hermes.ok) {
      warn("hermes CLI not found; restart the gateway manually after this wizard.");
    }
  } else if (changed > 0 && ctx.dryRun) {
    say("[dry-run] would offer: hermes gateway restart");
  }
  function usableChief(v) {
    return v && !isPlaceholderValue(v);
  }
}

// ── stage 4: tunnel / public domain ─────────────────────────────────────

async function stageTunnel(ctx) {
  const port = portOf(ctx);
  if (ctx.mode === "loopback") {
    setEnv(ctx, "TUNNEL_PROVIDER", "none");
    const pub = getEnv(ctx, "HERMES365_PUBLIC_BASE_URL");
    if (!pub || isPlaceholderValue(pub) || !pub.startsWith("http://127.0.0.1")) {
      setEnv(ctx, "HERMES365_PUBLIC_BASE_URL", `http://127.0.0.1:${port}`);
    }
    say("Loopback mode: no public URL, TUNNEL_PROVIDER=none. Teams/Bot stages are skipped.");
    return;
  }

  // Provider selection (keep an existing non-tailscale choice unless user picks otherwise).
  const currentProvider = getEnv(ctx, "TUNNEL_PROVIDER");
  let provider =
    ctx.args.tunnelProvider ??
    (["tailscale", "cloudflare", "devtunnel"].includes(currentProvider) ? currentProvider : "tailscale");
  if (!ctx.args.yes && !ctx.dryRun && !ctx.args.tunnelProvider) {
    provider = await ctx.prompter.select(
      "How should Teams reach this machine over HTTPS?",
      [
        { value: "tailscale", label: "Tailscale Funnel", hint: "free *.ts.net URL, automatic TLS (recommended)" },
        { value: "cloudflare", label: "Cloudflare Tunnel", hint: "keeps your domain; configure per infrastructure/cloudflare/config.example.yml" },
        { value: "devtunnel", label: "Azure devtunnel", hint: "configure the tunnel yourself; wizard only records the domain" },
      ],
      ["tailscale", "cloudflare", "devtunnel"].indexOf(provider)
    );
  } else if (ctx.dryRun) {
    say(`[dry-run] tunnel provider would default to: ${provider}`);
  }
  setEnv(ctx, "TUNNEL_PROVIDER", provider);

  // Domain detection.
  let detected = null;
  if (provider === "tailscale") {
    const res = execCapture(ctx, "tailscale", ["status", "--json"], { readOnly: true, timeoutMs: 15000 });
    if (res.status === 0) {
      try {
        detected = deriveTailscaleDomain(JSON.parse(res.stdout));
      } catch {
        detected = null;
      }
    }
    if (!detected) {
      const st = execCapture(ctx, "tailscale", ["status"], { readOnly: true, timeoutMs: 15000 });
      const m = /https:\/\/([a-z0-9.-]+\.ts\.net)/i.exec(st.stdout ?? "");
      if (m) detected = m[1].toLowerCase();
    }
  }
  const currentPub = getEnv(ctx, "HERMES365_PUBLIC_BASE_URL").replace(/^https?:\/\//, "").replace(/\/$/, "");
  const currentReal = currentPub && !isPlaceholderValue(currentPub) && currentPub.includes(".") ? currentPub : "";
  const defaultDomain = ctx.args.publicDomain ?? detected ?? currentReal ?? "";
  if (ctx.args.publicDomain) say(`Public domain (--public-domain): ${ctx.args.publicDomain}`);
  else if (defaultDomain) say(`Detected public domain: ${defaultDomain}`);
  const domain = await ctx.prompter.ask("Public domain (your-machine.your-tailnet.ts.net)", {
    defaultValue: defaultDomain,
    validate: (v) => {
      if (/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(v) && v.includes(".")) return true;
      warn("Enter a hostname like mac.tailnet.ts.net");
      return false;
    },
  });
  if (!domain && ctx.dryRun) {
    say("[dry-run] would ask for the public domain here (Tailscale not detected on this machine).");
    ctx.domain = "your-machine.your-tailnet.ts.net";
    setEnv(ctx, "HERMES365_PUBLIC_BASE_URL", `https://${ctx.domain}`);
    say(`[dry-run] would run: tailscale funnel --bg ${port} (after Tailscale is installed/signed in)`);
    return;
  }
  if (!domain) {
    throw new Error("A public domain is required in full/existing mode (or choose loopback mode). Re-run and provide it, or enable Tailscale so it can be detected.");
  }
  ctx.domain = domain.trim().toLowerCase();
  setEnv(ctx, "HERMES365_PUBLIC_BASE_URL", `https://${ctx.domain}`);

  if (provider !== "tailscale") {
    say(`Tunnel provider "${provider}" is configured outside this wizard. Make sure https://${ctx.domain} proxies to http://127.0.0.1:${port} (only port ${port}; never 8642/3979).`);
    return;
  }

  // Funnel enable (idempotent).
  const st = execCapture(ctx, "tailscale", ["funnel", "status"], { readOnly: true, timeoutMs: 15000 });
  if (st.status === 0 && funnelStatusShowsPort(st.stdout, port)) {
    ok(`Tailscale Funnel already serves port ${port} at https://${ctx.domain}`);
    return;
  }
  if (ctx.dryRun) {
    say(`[dry-run] would run: tailscale funnel --bg ${port} (and open the Funnel approval link if your tailnet needs one)`);
    return;
  }
  say(`Enabling Tailscale Funnel for http://127.0.0.1:${port} …`);
  let res = execCapture(ctx, "tailscale", ["funnel", "--bg", String(port)], { timeoutMs: 60000 });
  if (res.status !== 0) {
    const outputText = `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
    const url = /https:\/\/\S+/.exec(outputText)?.[0];
    if (url) {
      warn("Your tailnet needs Funnel enabled once:");
      openUrl(ctx, url);
      say(`  1) Open: ${url}`);
      say("  2) Enable Funnel for this tailnet, then come back.");
      await ctx.prompter.ask("Press Enter when Funnel is enabled (or type the domain to continue differently)");
      res = execCapture(ctx, "tailscale", ["funnel", "--bg", String(port)], { timeoutMs: 60000 });
    }
  }
  if (res.status === 0) {
    ok(`Tailscale Funnel on → https://${ctx.domain} (proxies 127.0.0.1:${port})`);
  } else {
    ctx.warnings.push(`could not enable Tailscale Funnel automatically. Run: tailscale funnel --bg ${port}`);
    warn(`Funnel not enabled yet. Run manually: tailscale funnel --bg ${port}  (the service stages continue; verify will flag the public URL).`);
  }
}

// ── stage 5: azure ──────────────────────────────────────────────────────

function azJson(ctx, args, { readOnly = false } = {}) {
  const res = execCapture(ctx, "az", args, { readOnly, timeoutMs: 120000 });
  if (res.status !== 0) return { ok: false, value: null, res };
  try {
    return { ok: true, value: JSON.parse(res.stdout || "null"), res };
  } catch {
    return { ok: true, value: (res.stdout ?? "").trim(), res };
  }
}

async function stageAzure(ctx) {
  if (ctx.mode === "loopback") {
    say("Loopback mode: skipping Azure/Entra provisioning.");
    return;
  }
  const probe = probeTool("az", ["version", "--output", "json"]);
  if (!probe.ok) {
    if (ctx.dryRun) {
      say("[dry-run] Azure CLI not found here. A real run would offer to install it, then run `az login` (browser) and provision the Entra app + Bot F0.");
      return;
    }
    throw new Error("Azure CLI (az) not found. Install it (see stage 1 hints), run `az login`, then re-run. Completed stages are skipped.");
  }
  let account = azJson(ctx, ["account", "show", "--query", "{tenantId:tenantId,name:name}", "-o", "json"], { readOnly: true });
  if (!account.ok) {
    if (ctx.dryRun) {
      say("[dry-run] would run `az login` (browser sign-in), then read tenant id + your Object ID automatically.");
      return;
    }
    warn("Not signed in to Azure CLI yet. A browser will open for Microsoft sign-in (the one manual step here).");
    const login = execInherit(ctx, "az", ["login"], { label: "Signing in with Azure CLI (browser)…" });
    if (login.status !== 0) throw new Error("`az login` did not complete. Re-run the wizard after signing in.");
    account = azJson(ctx, ["account", "show", "--query", "{tenantId:tenantId,name:name}", "-o", "json"], { readOnly: true });
    if (!account.ok) throw new Error("Azure CLI is signed in but `az account show` still fails. Run `az login` manually, then re-run.");
  }
  const tenantId = account.value?.tenantId;
  if (!tenantId || typeof tenantId !== "string") throw new Error("Could not read tenantId from Azure CLI. Run `az login`, then re-run.");
  ok(`Azure account: ${account.value?.name ?? "signed in"} (tenant ${maskSecret(tenantId)})`);
  setEnv(ctx, "ENTRA_TENANT_ID", tenantId);
  setEnv(ctx, "ALLOWED_TENANT_ID", tenantId);
  setEnv(ctx, "BOT_TENANT_ID", tenantId);

  const oidRes = execCapture(ctx, "az", ["ad", "signed-in-user", "show", "--query", "id", "-o", "tsv"], { readOnly: true, timeoutMs: 60000 });
  let ownerOid = oidRes.status === 0 ? (oidRes.stdout ?? "").trim() : "";
  if (!ownerOid) {
    ownerOid = await ctx.prompter.ask("Your Entra Object ID (az ad signed-in-user show --query id -o tsv)");
  }
  if (ownerOid) {
    const existing = getEnv(ctx, "ALLOWED_USER_OIDS").split(",").map((s) => s.trim()).filter((s) => s && isRealGuid(s));
    const merged = [...new Set([...existing, ownerOid])].join(",");
    setEnv(ctx, "ALLOWED_USER_OIDS", merged);
    ok("Owner allowlist includes your Object ID.");
  }

  const domain = ctx.domain ?? getEnv(ctx, "HERMES365_PUBLIC_BASE_URL").replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (!domain || isPlaceholderValue(domain)) {
    throw new Error("Public domain unknown at Azure stage. Re-run the wizard (Tunnel stage sets it before Azure).");
  }

  // Find or create the Entra app (single-app topology: tab SSO + bot share it).
  let appId = getEnv(ctx, "ENTRA_CLIENT_ID");
  const appUsable = isRealGuid(appId);
  let objectId = null;
  if (appUsable) {
    const show = azJson(ctx, ["ad", "app", "show", "--id", appId, "--query", "{id:id,appId:appId}", "-o", "json"], { readOnly: true });
    if (show.ok && show.value?.id) {
      objectId = show.value.id;
      ok(`Reusing existing Entra app ${maskSecret(appId)} from .env.`);
    } else {
      warn(`ENTRA_CLIENT_ID in .env (${maskSecret(appId)}) was not found in this tenant. Creating/selecting a fresh app.`);
      appId = "";
    }
  }
  if (!appId) {
    const list = azJson(ctx, ["ad", "app", "list", "--display-name", "Hermes 365", "--query", "[].{id:id,appId:appId}", "-o", "json"], { readOnly: true });
    const found = Array.isArray(list.value) && list.value.length > 0 ? list.value[0] : null;
    if (found?.appId) {
      appId = found.appId;
      objectId = found.id ?? null;
      ok(`Found existing "Hermes 365" app registration ${maskSecret(appId)}. Reusing it.`);
      if (list.value.length > 1) warn(`Found ${list.value.length} apps named "Hermes 365"; reusing the first (${maskSecret(appId)}).`);
    }
  }
  if (!appId) {
    const rgName = getEnv(ctx, "AZURE_RESOURCE_GROUP") || "rg-hermes365";
    const regionDefault = ctx.args.region || getEnv(ctx, "AZURE_LOCATION") || "westeurope";
    const region = ctx.dryRun
      ? regionDefault
      : await ctx.prompter.ask("Azure region for the free Bot resource group", { defaultValue: regionDefault });
    setEnv(ctx, "AZURE_LOCATION", region);
    if (!(await ctx.prompter.confirm(`Create resource group "${rgName}" (${region}), Entra app "Hermes 365", and a free Azure Bot?`, { defaultYes: true }))) {
      throw new Error("Azure creation declined. Approve it (or pre-create with docs/SETUP.md), then re-run.");
    }
    if (!ctx.dryRun) {
      const grp = execCapture(ctx, "az", ["group", "show", "--name", rgName], { readOnly: true, timeoutMs: 60000 });
      if (grp.status !== 0) {
        const created = execCapture(ctx, "az", ["group", "create", "--name", rgName, "--location", region, "--query", "name", "-o", "tsv"], { timeoutMs: 180000 });
        if (created.status !== 0) throw new Error(`az group create failed (exit ${created.status}). Fix Azure CLI access, then re-run.`);
        ok(`Resource group ${rgName} created.`);
      } else {
        ok(`Resource group ${rgName} already exists.`);
      }
      const createdApp = azJson(ctx, ["ad", "app", "create", "--display-name", "Hermes 365", "--sign-in-audience", "AzureADMyOrg", "--query", "{id:id,appId:appId}", "-o", "json"]);
      if (!createdApp.ok || !createdApp.value?.appId) throw new Error("az ad app create failed. Check permissions (Application Developer / Global Admin), then re-run.");
      appId = createdApp.value.appId;
      objectId = createdApp.value.id ?? null;
      ok(`Entra app created ${maskSecret(appId)}.`);
      const sp = execCapture(ctx, "az", ["ad", "sp", "create", "--id", appId], { timeoutMs: 120000 });
      if (sp.status === 0) ok("Service principal created.");
      else say("Service principal create returned an error (it may already exist). Continuing.");
    } else {
      appId = PLACEHOLDER_GUID;
      say("[dry-run] would create the Entra app + service principal here.");
    }
  }
  ctx.appId = appId;
  setEnv(ctx, "ENTRA_CLIENT_ID", appId);

  if (!objectId && appId !== PLACEHOLDER_GUID) {
    const show = azJson(ctx, ["ad", "app", "show", "--id", appId, "--query", "id", "-o", "tsv"], { readOnly: true });
    objectId = show.ok ? String(show.value).trim() : null;
  }
  if (objectId && appId !== PLACEHOLDER_GUID) {
    for (const body of buildEntraPatchBodies({ domain, appId })) {
      const res = execCapture(ctx, "az", ["rest", "--method", "PATCH", "--uri", `https://graph.microsoft.com/v1.0/applications/${objectId}`, "--headers", "Content-Type=application/json", "--body", JSON.stringify(body)], { timeoutMs: 120000 });
      if (res.status !== 0) throw new Error(`Graph PATCH for the Entra app failed (exit ${res.status}). Re-run the wizard; patches are idempotent.`);
    }
    ok(`Entra app configured for https://${domain} (redirects, access_as_user scope, Teams pre-authorization).`);
  }

  // Bot app id (single-app by default; keep a distinct existing BOT_APP_ID if present).
  const existingBotId = getEnv(ctx, "BOT_APP_ID");
  ctx.botAppId = isRealGuid(existingBotId) ? existingBotId : appId;
  if (isRealGuid(existingBotId) && existingBotId.toLowerCase() !== appId.toLowerCase()) {
    warn(`BOT_APP_ID differs from ENTRA_CLIENT_ID. Keeping both. Grant TeamsActivity.Send consent on the bot app (see docs/SETUP.md).`);
  }
  setEnv(ctx, "BOT_APP_ID", ctx.botAppId);

  const rg = getEnv(ctx, "AZURE_RESOURCE_GROUP") || "rg-hermes365";
  const botName = getEnv(ctx, "AZURE_BOT_NAME") || "hermes365-bot";
  setEnv(ctx, "AZURE_RESOURCE_GROUP", rg);
  setEnv(ctx, "AZURE_BOT_NAME", botName);

  if (appId !== PLACEHOLDER_GUID) {
    const endpoint = `https://${domain}/api/messages`;
    const show = execCapture(ctx, "az", ["bot", "show", "--resource-group", rg, "--name", botName], { readOnly: true, timeoutMs: 120000 });
    if (show.status === 0) {
      const upd = execCapture(ctx, "az", ["bot", "update", "--resource-group", rg, "--name", botName, "--endpoint", endpoint, "--query", "name", "-o", "tsv"], { timeoutMs: 120000 });
      if (upd.status === 0) ok(`Azure Bot "${botName}" endpoint → ${endpoint}`);
      else warn("Bot exists but endpoint update failed. Update it in the portal (Settings → Messaging endpoint), then re-run verify.");
    } else if (!ctx.dryRun) {
      const created = execCapture(ctx, "az", ["bot", "create", "--resource-group", rg, "--name", botName, "--app-type", "SingleTenant", "--appid", ctx.botAppId, "--tenant-id", tenantId, "--sku", "F0", "--endpoint", endpoint], { timeoutMs: 300000 });
      if (created.status !== 0) throw new Error(`az bot create failed (exit ${created.status}). See docs/SETUP.md §2.5, fix, then re-run (app creation is detected and skipped).`);
      ok(`Azure Bot "${botName}" created (F0 free).`);
      const teams = execCapture(ctx, "az", ["bot", "msteams", "create", "--resource-group", rg, "--name", botName], { timeoutMs: 180000 });
      if (teams.status === 0) ok("Teams channel enabled on the bot.");
      else warn(`"az bot msteams create" exited ${teams.status}. Enable the Teams channel in the Azure portal if needed.`);
    } else {
      say("[dry-run] would create/update the Azure Bot (F0) here.");
    }

    // Client secret: capture programmatically, never print.
    if (!getEnv(ctx, "BOT_APP_PASSWORD")) {
      if (ctx.dryRun) {
        say("[dry-run] would mint a bot client secret via Azure CLI and store it in .env");
      } else {
      say("Minting a bot client secret via Azure CLI (value goes straight to .env)…");
      const secret = execCapture(ctx, "az", ["ad", "app", "credential", "reset", "--id", ctx.botAppId, "--append", "--display-name", "hermes365-local", "--years", "2", "--query", "password", "-o", "tsv"], { timeoutMs: 120000 });
      const pw = (secret.stdout ?? "").trim();
      if (secret.status !== 0 || !pw) throw new Error("Could not mint the bot client secret via Azure CLI. Mint one in the portal (Certificates & secrets) and put it in BOT_APP_PASSWORD, then re-run.");
      setEnv(ctx, "BOT_APP_PASSWORD", pw, { secret: true });
      ok("Bot client secret stored in .env (expires in 2 years; never printed).");
      }
    } else {
      ok(`Bot client secret already in .env ${maskSecret(getEnv(ctx, "BOT_APP_PASSWORD"))}. Keeping it.`);
    }

    await stageGraphPermissions(ctx, appId);
  }
}

async function stageGraphPermissions(ctx, appId) {
  if (ctx.dryRun) {
    say(`[dry-run] would offer Graph delegated permissions (${OPTIONAL_GRAPH_PERMISSIONS.map((p) => p.name).join(", ")}) + admin consent`);
    return;
  }
  if (!(await ctx.prompter.confirm("Add optional Microsoft Graph permissions (User.Read, Calendars.Read, Mail.ReadWrite draft-only, Tasks.ReadWrite, Sites.Selected) and request admin consent?", { defaultYes: true }))) {
    say("Skipped Graph permissions. Add them later in the Entra portal if you use those panels (docs/SETUP.md §3).");
    return;
  }
  let added = 0;
  for (const perm of OPTIONAL_GRAPH_PERMISSIONS) {
    const res = execCapture(ctx, "az", ["ad", "app", "permission", "add", "--id", appId, "--api", perm.resourceAppId, "--api-permissions", `${perm.id}=Scope`], { timeoutMs: 120000 });
    if (res.status === 0) added++;
  }
  say(`Graph permission requests sent (${added}/${OPTIONAL_GRAPH_PERMISSIONS.length} newly added; already-present ones are fine).`);
  const consent = execCapture(ctx, "az", ["ad", "app", "permission", "admin-consent", "--id", appId], { timeoutMs: 180000 });
  if (consent.status === 0) {
    ok("Admin consent granted for the tenant.");
  } else {
    warn("Admin consent needs a tenant admin. Opening the app registration page. Use \"Grant admin consent for ...\" there if you are an admin.");
    openUrl(ctx, `https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Overview/appId/${appId}`);
    ctx.warnings.push("Graph admin consent pending. Grant it in the Entra portal (API permissions) if not done.");
  }
}

// ── stage 6: config finalize ────────────────────────────────────────────

async function stageConfig(ctx) {
  const defaults = [
    ["HERMES365_HOST", "127.0.0.1"],
    ["HERMES365_PORT", String(PRIMARY_PORT)],
    ["HERMES365_LOCAL_DIAG_PORT", String(DIAG_PORT)],
    ["HERMES365_DB_PATH", dbPathOf(ctx)],
    ["HERMES365_MAX_CONCURRENT_RUNS", "3"],
    ["HERMES365_APPROVAL_TTL_SECONDS", "86400"],
    ["HERMES365_LOG_LEVEL", "info"],
    ["HERMES365_TRUST_PROXY", "false"],
  ];
  for (const [k, v] of defaults) {
    const cur = getEnv(ctx, k);
    if (!cur || isPlaceholderValue(cur)) setEnv(ctx, k, v);
  }
  if (ctx.mode === "loopback") {
    for (const k of ["ENTRA_TENANT_ID", "ENTRA_CLIENT_ID", "ALLOWED_TENANT_ID", "BOT_APP_ID", "BOT_TENANT_ID"]) {
      if (!isRealGuid(getEnv(ctx, k))) setEnv(ctx, k, PLACEHOLDER_GUID);
    }
    if (!getEnv(ctx, "ALLOWED_USER_OIDS") || isPlaceholderValue(getEnv(ctx, "ALLOWED_USER_OIDS"))) {
      setEnv(ctx, "ALLOWED_USER_OIDS", PLACEHOLDER_GUID);
    }
    if (!getEnv(ctx, "BOT_APP_PASSWORD")) setEnv(ctx, "BOT_APP_PASSWORD", "loopback-only-not-used", { secret: true });
    say("Loopback placeholders written (GUIDs are dummies; no Azure calls will be made). Replace them by re-running in full mode.");
  }

  const { problems, warnings: validationWarnings } = validateWizardConfig(ctx.env, { loopback: ctx.mode === "loopback" });
  for (const w of validationWarnings) warn(w);
  if (problems.length > 0) {
    for (const p of problems) warn(`config: ${p}`);
    if (!ctx.dryRun) {
      throw new Error(`Configuration incomplete:\n${problems.map((p) => `  - ${p}`).join("\n")}\nFix .env (or re-run the wizard), then continue.`);
    }
    say("[dry-run] configuration problems above would block a real run.");
    return;
  }
  ok(`Configuration validates${ctx.mode === "loopback" ? " for loopback" : ""} (${ctx.envFile}).`);
  if (!ctx.dryRun && ctx.envFile.includes(REPO_ROOT)) {
    try {
      chmodSync(ctx.envFile, 0o600);
    } catch {
      // Windows
    }
  }
}

// ── stage 7: build + service + teams package ────────────────────────────

async function runPnpm(ctx, args, label) {
  // pnpm shim: on Windows the .cmd shim needs a shell; spawnSync handles .cmd via PATHEXT in modern Node? Use shell only on win32 for pnpm.
  if (ctx.dryRun) {
    step(`[dry-run] would run: pnpm ${args.join(" ")} (${label})`);
    return 0;
  }
  step(label);
  const res = spawnSync(process.platform === "win32" ? "pnpm.cmd" : "pnpm", args, {
    stdio: "inherit",
    cwd: REPO_ROOT,
    timeout: 900000,
    shell: process.platform === "win32",
  });
  return res.status ?? -1;
}

async function portServing(ctx) {
  const r = await fetchText(`http://127.0.0.1:${portOf(ctx)}/healthz`, { timeoutMs: 2000 });
  return r.status === 200;
}

async function stageBuild(ctx) {
  const needsInstall = ctx.force || !existsSync(join(REPO_ROOT, "node_modules"));
  if (needsInstall) {
    const code = await runPnpm(ctx, ["install", "--frozen-lockfile"], "Installing dependencies (pnpm install)…");
    if (code !== 0 && !ctx.dryRun) throw new Error(`pnpm install exited ${code}. Fix the error above and re-run.`);
  } else {
    say("Dependencies already installed (node_modules present). Skipping pnpm install.");
  }
  const buildCode = await runPnpm(ctx, ["build"], "Building Hermes 365 (pnpm build)…");
  if (buildCode !== 0 && !ctx.dryRun) throw new Error(`pnpm build exited ${buildCode}. Fix the error above and re-run.`);
  if (!ctx.dryRun && !existsSync(join(REPO_ROOT, "services", "integration", "dist", "index.js"))) {
    throw new Error("Build finished but services/integration/dist/index.js is missing. Check the build output above.");
  }

  // Background service.
  await installService(ctx);
  await packageTeams(ctx);
}

async function installService(ctx) {
  const port = portOf(ctx);
  const serving = ctx.dryRun ? false : await portServing(ctx);
  if (process.platform === "darwin") {
    const label = "com.hermes365.integration";
    const plistPath = join(homedir(), "Library", "LaunchAgents", `${label}.plist`);
    const loadedRes = spawnSync("launchctl", ["print", `gui/${process.getuid?.() ?? 501}/${label}`], { encoding: "utf8", timeout: 15000 });
    const loaded = loadedRes.status === 0;
    if (serving && !loaded && !ctx.force) {
      warn(`Port ${port} already serves Hermes 365 but is not under launchd. Skipping service install so the running copy is not disturbed. Stop it and re-run (or pass --force) to take over under launchd.`);
      return;
    }
    if (loaded && !ctx.force && !ctx.dryRun) {
      // Refresh plist anyway (cheap, keeps env-file path correct), then kickstart.
      say("launchd service already loaded. Refreshing its plist and restarting it.");
    }
    const templatePath = join(REPO_ROOT, "infrastructure", "launchd", "com.hermes365.integration.plist.template");
    if (!existsSync(templatePath)) throw new Error(`launchd template missing: ${templatePath}`);
    const rendered = renderLaunchdPlist(readFileSync(templatePath, "utf8"), {
      nodePath: process.execPath,
      repoRoot: REPO_ROOT,
      homeDir: homedir(),
    });
    const logsDir = join(ctx.home, ".hermes365", "logs");
    if (ctx.dryRun) {
      say(`[dry-run] would install launchd service → ${plistPath} (node --env-file=${join(REPO_ROOT, ".env")}), then bootstrap + kickstart.`);
      return;
    }
    mkdirSync(dirname(plistPath), { recursive: true });
    mkdirSync(logsDir, { recursive: true, mode: 0o700 });
    backupFile(ctx, plistPath, join(ctx.home, ".hermes365", "backups", stamp()), "com.hermes365.integration.plist");
    writeFileSync(plistPath, rendered, { encoding: "utf8", mode: 0o644 });
    const uid = process.getuid?.() ?? 501;
    spawnSync("launchctl", ["bootout", `gui/${uid}/${label}`], { encoding: "utf8", timeout: 30000 });
    let boot = spawnSync("launchctl", ["bootstrap", `gui/${uid}`, plistPath], { encoding: "utf8", timeout: 30000 });
    if (boot.status !== 0) {
      boot = spawnSync("launchctl", ["load", "-w", plistPath], { encoding: "utf8", timeout: 30000 });
    }
    if (boot.status !== 0) {
      throw new Error(`launchctl could not load the service (exit ${boot.status}). Check: launchctl print gui/${uid}/${label}. Full manual steps in docs/INSTALLATION.md §6.`);
    }
    spawnSync("launchctl", ["kickstart", "-k", `gui/${uid}/${label}`], { encoding: "utf8", timeout: 30000 });
    ok(`Background service installed (${label}); logs: ${logsDir}/integration.{stdout,stderr}.log`);
    return;
  }
  if (process.platform === "win32") {
    if (serving && !ctx.force) {
      warn(`Port ${port} already serves Hermes 365. Skipping scheduled-task install (pass --force to reinstall).`);
      return;
    }
    if (ctx.dryRun) {
      say("[dry-run] would run: powershell -File infrastructure/windows/install-service.ps1");
      return;
    }
    const script = join(REPO_ROOT, "infrastructure", "windows", "install-service.ps1");
    const res = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-RepoPath", REPO_ROOT], { encoding: "utf8", timeout: 180000, cwd: REPO_ROOT });
    if (res.status !== 0) throw new Error(`install-service.ps1 exited ${res.status}. Run it manually in PowerShell for the full error, then re-run.`);
    ok("Windows Scheduled Task Hermes365Integration registered and started.");
    return;
  }
  // Linux / WSL2
  if (ctx.dryRun) {
    say("[dry-run] would install a systemd --user unit when available, else print the foreground command.");
    return;
  }
  const hasSystemd = spawnSync("systemctl", ["--user", "show-environment"], { encoding: "utf8", timeout: 15000 }).status === 0;
  if (!hasSystemd) {
    warn("No systemd --user session detected. Run in the foreground instead:");
    say(`  cd "${REPO_ROOT}" && node --env-file="${ctx.envFile}" services/integration/dist/index.js`);
    return;
  }
  const unitDir = join(ctx.home, ".config", "systemd", "user");
  mkdirSync(unitDir, { recursive: true });
  const unit = `[Unit]
Description=Hermes 365 integration service
After=network.target

[Service]
Type=simple
WorkingDirectory=${REPO_ROOT}
ExecStart=${process.execPath} --env-file=${ctx.envFile} ${join(REPO_ROOT, "services", "integration", "dist", "index.js")}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
`;
  writeFileSync(join(unitDir, "hermes365.service"), unit, { encoding: "utf8", mode: 0o644 });
  spawnSync("systemctl", ["--user", "daemon-reload"], { encoding: "utf8", timeout: 30000 });
  const en = spawnSync("systemctl", ["--user", "enable", "--now", "hermes365.service"], { encoding: "utf8", timeout: 60000 });
  if (en.status !== 0) throw new Error("systemctl --user enable --now hermes365.service failed. Check: systemctl --user status hermes365.service");
  ok("systemd --user service hermes365 installed and started.");
}

async function packageTeams(ctx) {
  if (ctx.mode === "loopback") {
    say("Loopback mode: skipping Teams package (no Entra/Bot ids).");
    return;
  }
  const appId = isRealGuid(getEnv(ctx, "ENTRA_CLIENT_ID")) ? getEnv(ctx, "ENTRA_CLIENT_ID") : ctx.appId;
  const botId = isRealGuid(getEnv(ctx, "BOT_APP_ID")) ? getEnv(ctx, "BOT_APP_ID") : ctx.botAppId ?? appId;
  const domain = ctx.domain ?? getEnv(ctx, "HERMES365_PUBLIC_BASE_URL").replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (!appId || isPlaceholderValue(appId) || !domain || isPlaceholderValue(domain)) {
    warn("Skipping Teams package: Entra app id or public domain not configured yet.");
    return;
  }
  if (ctx.dryRun) {
    say(`[dry-run] would run: pnpm package:teams (TEAMS_APP_ID=${maskSecret(appId)} PUBLIC_DOMAIN=${domain})`);
    return;
  }
  const res = spawnSync(process.execPath, [join(REPO_ROOT, "scripts", "package-teams-app.mjs")], {
    encoding: "utf8",
    cwd: REPO_ROOT,
    timeout: 120000,
    env: {
      ...process.env,
      TEAMS_APP_ID: appId,
      BOT_APP_ID: botId,
      ENTRA_CLIENT_ID: appId,
      PUBLIC_DOMAIN: domain,
    },
  });
  if (res.status !== 0) throw new Error(`Teams packaging failed (exit ${res.status}): ${(res.stderr ?? res.stdout ?? "").trim().split(/\r?\n/).slice(-3).join(" ")}`);
  const zipPath = join(REPO_ROOT, "apps", "teams", "hermes365-teams-app.zip");
  if (!existsSync(zipPath)) {
    // Packaging exited 0 but produced no artifact — never claim success (OPS-2).
    throw new Error(`Teams packaging reported success but no package exists at ${zipPath}`);
  }
  ok(`Teams package built: ${zipPath}`);
}

// ── stage 8: verify ─────────────────────────────────────────────────────

async function stageVerify(ctx) {
  const port = portOf(ctx);
  const diagPort = Number.parseInt(getEnv(ctx, "HERMES365_LOCAL_DIAG_PORT") || String(DIAG_PORT), 10) || DIAG_PORT;
  if (ctx.dryRun) {
    say(`[dry-run] would check: http://127.0.0.1:${port}/healthz, /app/, fail-closed 401 on /api/v1/agents, loopback diagnostics :${diagPort}, Hermes gateway reachability${ctx.mode === "loopback" ? "" : ", public https://domain/healthz"}.`);
    return;
  }
  // Poll healthz briefly (service may still be starting under launchd/systemd).
  let health = { status: 0, text: "" };
  for (let i = 0; i < 15; i++) {
    health = await fetchText(`http://127.0.0.1:${port}/healthz`, { timeoutMs: 2000 });
    if (health.status === 200) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  const results = [];
  const check = (name, passed, detail, fix) => {
    line(`  ${passed ? "✓" : "✗"} ${name}${detail ? `: ${detail}` : ""}`);
    results.push({ name, passed, fix: passed ? null : fix });
  };

  check("Service health (/healthz)", health.status === 200, health.status === 200 ? "200 OK" : `got HTTP ${health.status || "no response"}`, `start the service (docs/INSTALLATION.md §6) or check its logs`);
  const app = await fetchText(`http://127.0.0.1:${port}/app/`);
  check("Web app (/app/)", app.status === 200 && app.text.includes('id="root"'), app.status === 200 ? "200 OK" : `HTTP ${app.status}`, "rebuild the web app (pnpm build) and restart the service");
  const agents = await fetchText(`http://127.0.0.1:${port}/api/v1/agents`);
  check("Fail-closed auth (/api/v1/agents → 401)", agents.status === 401, `HTTP ${agents.status}`, "service must reject unauthenticated calls. Check it is this build on the right port");

  // Diagnostics (token file next to the DB; never printed).
  const dbDir = dirname(dbPathOf(ctx));
  const tokenPath = join(dbDir, "local-diag-token");
  const diagToken = existsSync(tokenPath) ? readFileSync(tokenPath, "utf8").trim() : "";
  const diag = await fetchText(`http://127.0.0.1:${diagPort}/local/diagnostics`, {
    headers: diagToken ? { Authorization: `Bearer ${diagToken}` } : {},
  });
  let diagBody = null;
  try {
    diagBody = JSON.parse(diag.text);
  } catch {
    diagBody = null;
  }
  const gatewayOk = Boolean(diagBody?.hermes?.gatewayReachable);
  check(
    "Hermes gateway reachable (via diagnostics)",
    gatewayOk,
    diagBody ? `Hermes ${diagBody.hermes?.hermesVersion ?? "?"} · agents ${diagBody.discoveredAgentsCount?.value ?? "?"} · tunnel ${diagBody.tunnel?.provider ?? "?"}` : `diagnostics HTTP ${diag.status}`,
    "enable the Hermes api_server (API_SERVER_ENABLED=true on 127.0.0.1:8642 with matching API_SERVER_KEY), run `hermes gateway restart`, then re-run verify (--only verify)"
  );

  if (ctx.mode !== "loopback") {
    const pub = getEnv(ctx, "HERMES365_PUBLIC_BASE_URL");
    if (pub?.startsWith("https://")) {
      const pubHealth = await fetchText(`${pub}/healthz`, { timeoutMs: 8000 });
      const passed = pubHealth.status === 200;
      line(`  ${passed ? "✓" : "⚠"} Public URL (${pub}/healthz): HTTP ${pubHealth.status || "unreachable"}${passed ? "" : " (may lag tunnel/DNS; re-check in a minute)"}`);
      if (!passed) results.push({ name: "Public URL", passed: true, _warnOnly: true, fix: null });
    }
  }

  const failed = results.filter((r) => !r.passed);
  if (failed.length > 0) {
    throw new Error(`Verification failed:${failed.map((f) => `\n  - ${f.name}: ${f.fix}`).join("")}`);
  }
  ok("All live checks passed.");
}

function printHandoff(ctx) {
  line("");
  line("  ── Hermes 365 is deployed ───────────────────────────────────");
  const port = portOf(ctx);
  line(`  Local app:    http://127.0.0.1:${port}/app/`);
  if (ctx.mode !== "loopback") {
    line(`  Public app:   ${getEnv(ctx, "HERMES365_PUBLIC_BASE_URL")}/app/`);
    const zip = join(REPO_ROOT, "apps", "teams", "hermes365-teams-app.zip");
    if (!ctx.dryRun && existsSync(zip)) {
      line("");
      line("  One last manual step (≈1 minute). Upload the Teams app:");
      line(`    1. In Teams: Apps → Manage your apps → Upload a custom app`);
      line(`       (or Teams Admin Center → Teams apps → Manage apps → Upload new app)`);
      line(`    2. Choose: ${zip}`);
      line("    3. Open Hermes 365 from the new app. Sign in with your Microsoft account.");
    }
  }
  line("");
  line("  Useful:");
  line("    pnpm test:live     re-run the live smoke checks any time");
  line("    pnpm setup         re-run this wizard (idempotent; repairs drift)");
  line("    pnpm setup --dry-run   preview what a re-run would change");
  if (process.platform === "darwin") {
    line("    Logs (launchd):    ~/.hermes365/logs/integration.stderr.log");
    line("    Restart:           launchctl kickstart -k gui/$(id -u)/com.hermes365.integration");
  } else if (process.platform === "win32") {
    line("    Restart:           Restart-ScheduledTask Hermes365Integration");
  } else {
    line("    Restart:           systemctl --user restart hermes365");
  }
  line("  Uninstall / domain change: see docs/INSTALLATION.md §8 (re-running");
  line("  `pnpm setup` after a tunnel domain change updates Entra + Bot + package).");
  if (ctx.warnings.length > 0) {
    line("");
    warn("Items needing attention:");
    for (const w of ctx.warnings) say(`- ${w}`);
  }
}

// ── uninstall ───────────────────────────────────────────────────────────

async function runUninstall(ctx) {
  const plan = buildUninstallPlan({
    platform: process.platform,
    homeDir: ctx.home,
    purgeData: Boolean(ctx.args.purgeData),
  });
  // The launchd plist lives in the REAL home even when --home overrides
  // detection homes for tests; retarget that one path for real runs.
  if (process.platform === "darwin" && !ctx.args.home) {
    for (const s of plan) if (s.kind === "remove-file") s.path = join(homedir(), "Library", "LaunchAgents", "com.hermes365.integration.plist");
  }
  stageLine("-", "-", "Uninstall Hermes 365");
  for (const s of plan) say(`${ctx.dryRun ? "[dry-run] would: " : ""}${s.label}${s.path ? `: ${s.path}` : ""}`);
  if (ctx.dryRun) {
    say("Dry-run: nothing was changed. Re-run without --dry-run to execute.");
    return;
  }
  const purge = Boolean(ctx.args.purgeData);
  if (!(await ctx.prompter.confirm(`Uninstall the Hermes 365 service${purge ? " AND delete ~/.hermes365 data" : ""}?`, { defaultYes: true }))) {
    say("Uninstall cancelled. Nothing changed.");
    return;
  }
  const uid = (() => { try { return process.getuid?.() ?? 501; } catch { return 501; } })();
  for (const s of plan) {
    try {
      if (s.kind === "launchd-bootout") {
        spawnSync("launchctl", ["bootout", `gui/${uid}/com.hermes365.integration`], { timeout: 30000 });
        ok("launchd service unloaded (if it was loaded).");
      } else if (s.kind === "windows-task-remove") {
        const res = spawnSync("powershell.exe", ["-NoProfile", "-Command", `Unregister-ScheduledTask -TaskName '${s.taskName}' -Confirm:$false -ErrorAction SilentlyContinue`], { timeout: 60000 });
        ok(res.status === 0 ? "Scheduled Task removed." : "Scheduled Task removal attempted (may not have existed).");
      } else if (s.kind === "systemd-disable") {
        spawnSync("systemctl", ["--user", "disable", "--now", s.unit], { timeout: 60000 });
        ok("systemd --user service disabled (if it was enabled).");
      } else if (s.kind === "tailscale-funnel-off") {
        const ts = spawnSync("tailscale", ["funnel", "--https=443", "off"], { timeout: 30000 });
        if (ts.status !== 0) spawnSync("tailscale", ["funnel", "off"], { timeout: 30000 });
        ok("Tailscale Funnel turned off (if the CLI is present).");
      } else if (s.kind === "remove-file") {
        if (s.path && existsSync(s.path)) { rmSync(s.path, { force: true }); ok(`removed ${s.label}: ${s.path}`); }
        else say(`not present, skipping: ${s.label}`);
      } else if (s.kind === "remove-data") {
        // Safety rail: only ever delete a directory literally named .hermes365.
        if (s.path?.endsWith("/.hermes365") && s.path !== "/.hermes365") {
          rmSync(s.path, { recursive: true, force: true });
          ok(`deleted data directory ${s.path}`);
        } else {
          warn(`refusing to delete unexpected path: ${s.path}`);
        }
      } else if (s.kind === "keep-data") {
        say(`kept data: ${s.path} (re-run with --purge-data to delete)`);
      } else if (s.kind === "keep-hermes") {
        say(s.label);
      }
    } catch (err) {
      warn(`${s.label} failed (${err instanceof Error ? err.message : String(err)}); continue manually if needed`);
    }
  }
  line("");
  line("  Hermes 365 service removed. The repo checkout and .env were left in");
  line("  place; delete the folder to finish. Hermes (~/.hermes) was not touched.");
}

// ── main ────────────────────────────────────────────────────────────────

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(HELP);
    return;
  }
  const ctx = buildContext(args);
  const selected = STAGES.filter((s) => (!args.only || args.only.includes(s)) && !args.skip.has(s));

  line("");
  line(`  ${paint("Hermes 365 setup", "brand", COLOR)}`);
  line(`  Repo: ${REPO_ROOT}`);
  line(`  .env: ${ctx.envFile}${existsSync(ctx.envFile) ? "" : " (will be created)"}`);
  if (args.dryRun) line("  Mode: DRY-RUN. Detection only, nothing will be changed.");
  line("");

  if (args.uninstall) {
    try {
      await runUninstall(ctx);
    } catch (err) {
      failLine(`Uninstall stopped: ${err instanceof Error ? err.message : String(err)}`);
      ctx.prompter.close();
      process.exit(1);
    }
    ctx.prompter.close();
    return;
  }

  try {
    for (const id of selected) {
      const idx = STAGES.indexOf(id) + 1;
      stageLine(idx, STAGES.length, STAGE_TITLES[id]);
      // Mode-dependent skips are announced inside stages; azure/tunnel adapt to ctx.mode.
      if (id === "azure" && ctx.mode === null) ctx.mode = autoDetectMode(ctx);
      if (id === "tunnel" && ctx.mode === null) ctx.mode = autoDetectMode(ctx);
      await STAGE_FNS[id](ctx);
      line("");
    }
  } catch (err) {
    failLine(`Setup stopped: ${err instanceof Error ? err.message : String(err)}`);
    line("");
    line("  Nothing is lost: progress already written stays in place.");
    line("  Fix the item above, then re-run `pnpm setup`. Finished stages");
    line("  detect existing state and skip straight to what remains.");
    ctx.prompter.close();
    process.exit(1);
  }

  if ((!args.only || args.only.includes("verify")) && !args.skip.has("verify")) {
    printHandoff(ctx);
  } else {
    line("  Done (partial run). Full verification: pnpm setup --only verify");
  }
  ctx.prompter.close();
}

const STAGE_FNS = {
  tools: stageTools,
  mode: stageMode,
  hermes: stageHermes,
  tunnel: stageTunnel,
  azure: stageAzure,
  config: stageConfig,
  build: stageBuild,
  verify: stageVerify,
};

main().catch((err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exit(1);
});
