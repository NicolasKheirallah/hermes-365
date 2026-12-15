#!/usr/bin/env node
/**
 * Loopback-only API server for the Hermes 365 setup wizard UI (this app).
 *
 * Serves the built wizard (apps/setup-ui/dist) and a token-gated API that
 * reports setup state and streams `scripts/setup.mjs` wizard runs over SSE:
 *   GET  /api/state  → SetupState (tools, masked env, mode, service health)
 *   POST /api/run    → SSE stream of {type:"log"|"stage"|"done"} events
 *   POST /api/stop   → terminate the active run (SIGTERM, then SIGKILL)
 *
 * Security posture: binds 127.0.0.1 only, requires the per-launch random
 * `x-setup-token` header on every /api/* call (timing-safe compare), never
 * returns secret values (env fields are masked/presence-only), and runs the
 * wizard always with --yes (non-interactive; stages that need a human open
 * their own browser flows via the engine). The token is printed once in the
 * launch URL; treat that URL like a password while the server lives.
 *
 * Usage: node apps/setup-ui/server.mjs [--port 3980] [--env-path <path>] [--open]
 *        pnpm setup:ui
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  deriveTailscaleDomain,
  isPlaceholderValue,
  isRealGuid,
  maskSecret,
  parseEnvText,
  versionAtLeast,
} from "../../scripts/deploy/lib.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..");
const DIST_DIR = join(HERE, "dist");
const ENGINE = join(REPO_ROOT, "scripts", "setup.mjs");
const PRIMARY_PORT = 3978;

function parseArgs(argv) {
  const out = {
    port: 3980,
    // Env overrides (used by tests): HERMES365_SETUP_UI_ENV_PATH for the .env
    // file, HERMES365_SETUP_UI_HOME for the Hermes home directory.
    envPath: process.env.HERMES365_SETUP_UI_ENV_PATH
      ? resolve(process.env.HERMES365_SETUP_UI_ENV_PATH)
      : join(REPO_ROOT, ".env"),
    open: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--open") out.open = true;
    else if (a === "--port") out.port = Number.parseInt(argv[++i] ?? "3980", 10);
    else if (a.startsWith("--port=")) out.port = Number.parseInt(a.slice("--port=".length), 10);
    else if (a === "--env-path") out.envPath = resolve(argv[++i] ?? out.envPath);
    else if (a.startsWith("--env-path=")) out.envPath = resolve(a.slice("--env-path=".length));
    else if (a === "--help" || a === "-h") out.help = true;
  }
  if (!Number.isInteger(out.port) || out.port < 0 || out.port > 65535) out.port = 3980;
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log("Usage: node apps/setup-ui/server.mjs [--port 3980] [--env-path <path>] [--open]");
  process.exit(0);
}

const TOKEN = randomBytes(32).toString("hex");
const TOKEN_BUF = Buffer.from(TOKEN);

function tokenOk(req) {
  const presented = req.headers["x-setup-token"];
  if (typeof presented !== "string") return false;
  const buf = Buffer.from(presented);
  return buf.length === TOKEN_BUF.length && timingSafeEqual(buf, TOKEN_BUF);
}

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'",
};

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-cache", ...SECURITY_HEADERS });
  res.end(payload);
}

function readEnvMap() {
  try {
    if (!existsSync(args.envPath)) return new Map();
    return parseEnvText(readFileSync(args.envPath, "utf8"));
  } catch {
    return new Map();
  }
}

function probeTool(cmd, cmdArgs = ["--version"]) {
  try {
    const res = spawnSync(cmd, cmdArgs, { encoding: "utf8", timeout: 8_000 });
    if (res.error || res.status !== 0) return { ok: false, version: null };
    const raw = `${res.stdout ?? ""}${res.stderr ?? ""}`;
    const m = /(\d+\.\d+(?:\.\d+)?)/.exec(raw);
    return { ok: true, version: m ? m[1] : null };
  } catch {
    return { ok: false, version: null };
  }
}

function hermesHome(env) {
  // HERMES365_SETUP_UI_HOME overrides the user home directory (tests point it
  // at a fixture home containing .hermes/profiles/...).
  if (process.env.HERMES365_SETUP_UI_HOME) return join(resolve(process.env.HERMES365_SETUP_UI_HOME), ".hermes");
  const configured = env.get("HERMES_HOME");
  if (configured && !isPlaceholderValue(configured)) return configured;
  return join(homedir(), ".hermes");
}

async function collectState() {
  const env = readEnvMap();
  const get = (k) => {
    const v = env.get(k);
    return v && !isPlaceholderValue(v) ? v : null;
  };

  const nodeVersion = process.version.replace(/^v/, "");
  const pnpm = probeTool("pnpm");
  const hermes = probeTool("hermes", ["--version"]);
  let az = probeTool("az", ["version", "--output", "json"]);
  if (az.ok) {
    try {
      const j = JSON.parse(spawnSync("az", ["version", "--output", "json"], { encoding: "utf8", timeout: 15_000 }).stdout);
      if (j?.["azure-cli"]) az = { ok: true, version: String(j["azure-cli"]) };
    } catch {
      // probeTool fallback version stands
    }
  }
  const tailscale = probeTool("tailscale", ["version"]);
  const git = probeTool("git");

  const tools = [
    { name: "node", label: "Node.js ≥ 22.13", ok: versionAtLeast(nodeVersion, "22.13.0"), version: nodeVersion, required: true },
    { name: "pnpm", label: "pnpm ≥ 10", ok: pnpm.ok && (!pnpm.version || versionAtLeast(pnpm.version, "10")), version: pnpm.version, required: true },
    {
      name: "hermes",
      label: "Hermes Agent ≥ 0.23.1",
      ok: hermes.ok && (!hermes.version || versionAtLeast(hermes.version, "0.23.1")),
      version: hermes.version,
      required: true,
    },
    { name: "az", label: "Azure CLI (az)", ok: az.ok, version: az.version, required: false },
    { name: "tailscale", label: "Tailscale CLI", ok: tailscale.ok, version: tailscale.version, required: false },
    { name: "git", label: "Git", ok: git.ok, version: git.version, required: false },
  ];

  const clientId = get("ENTRA_CLIENT_ID");
  const botAppId = get("BOT_APP_ID");
  const modeDetected = isRealGuid(clientId ?? "") && isRealGuid(botAppId ?? "") ? "existing" : "full";

  let tailscaleDomain = null;
  if (tailscale.ok) {
    try {
      const res = spawnSync("tailscale", ["status", "--json"], { encoding: "utf8", timeout: 8_000 });
      if (res.status === 0 && res.stdout) tailscaleDomain = deriveTailscaleDomain(JSON.parse(res.stdout));
    } catch {
      tailscaleDomain = null;
    }
  }

  let hermesProfiles = 0;
  try {
    const profilesDir = join(hermesHome(env), "profiles");
    hermesProfiles = readdirSync(profilesDir, { withFileTypes: true }).filter((e) => e.isDirectory()).length;
  } catch {
    hermesProfiles = 0;
  }

  const port = Number.parseInt(get("HERMES365_PORT") ?? "", 10) || PRIMARY_PORT;
  let serviceRunning = false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1_500);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: ctrl.signal });
      serviceRunning = res.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    serviceRunning = false;
  }

  return {
    tools,
    modeDetected,
    envPresent: existsSync(args.envPath),
    env: {
      publicBaseUrl: get("HERMES365_PUBLIC_BASE_URL"),
      tunnelProvider: get("TUNNEL_PROVIDER"),
      port: get("HERMES365_PORT"),
      chiefOfStaff: get("HERMES_DEFAULT_CHIEF_OF_STAFF"),
      entraClientIdMasked: clientId ? maskSecret(clientId) : null,
      entraConfigured: isRealGuid(clientId ?? "") && isRealGuid(get("ENTRA_TENANT_ID") ?? ""),
      botSecretPresent: Boolean(get("BOT_APP_PASSWORD")?.trim()),
      hermesKeyPresent: Boolean(get("HERMES_API_SERVER_KEY")?.trim()),
    },
    tailscaleDomain,
    hermesProfiles,
    serviceRunning,
  };
}

// ── wizard runs ─────────────────────────────────────────────────────────

let activeRun = null; // { child, killTimer } | null
let stateCache = null; // { at, state }: 3s TTL; ?fresh=1 bypasses (Re-check button). Detection spawns ~6 tool probes, dominated by the slowest CLI startup.

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching ESC is the point — strips ANSI color codes from spawned CLI output.
const ANSI_RE = /\x1b\[[0-9;]*m/g;
const STAGE_RE = /Stage (\d+)\/(\d+) · (.+)$/;

function buildRunArgs(body) {
  const out = ["--yes"];
  const mode = typeof body?.mode === "string" ? body.mode : null;
  if (mode && ["full", "existing", "loopback"].includes(mode)) out.push(`--mode=${mode}`);
  if (body?.dryRun === true) out.push("--dry-run");
  if (body?.force === true) out.push("--force");
  if (body?.uninstall === true) out.push("--uninstall");
  if (body?.purgeData === true) out.push("--purge-data");
  if (Array.isArray(body?.only) && body.only.length > 0) {
    const only = body.only.filter((s) => typeof s === "string").join(",");
    if (only) out.push(`--only=${only}`);
  }
  if (typeof body?.publicDomain === "string" && body.publicDomain.trim()) out.push(`--public-domain=${body.publicDomain.trim()}`);
  if (typeof body?.tunnelProvider === "string" && ["tailscale", "cloudflare", "devtunnel"].includes(body.tunnelProvider)) {
    out.push(`--tunnel-provider=${body.tunnelProvider}`);
  }
  if (typeof body?.region === "string" && body.region.trim()) out.push(`--region=${body.region.trim()}`);
  if (args.envPath !== join(REPO_ROOT, ".env")) out.push(`--env-path=${args.envPath}`);
  return out;
}

function handleRun(req, res) {
  if (activeRun) {
    sendJson(res, 409, { error: "A wizard run is already in progress" });
    return;
  }
  const chunks = [];
  let size = 0;
  req.on("data", (c) => {
    size += c.length;
    if (size > 64 * 1024) req.destroy();
    else chunks.push(c);
  });
  req.on("end", () => {
    let body = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
      sendJson(res, 400, { error: "Invalid JSON body" });
      return;
    }
    const child = spawn(process.execPath, [ENGINE, ...buildRunArgs(body)], {
      cwd: REPO_ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const run = { child, killTimer: null };
    activeRun = run;

    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    const send = (event) => {
      if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    const onLine = (text) => {
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.replace(ANSI_RE, "");
        if (!line.trim()) continue;
        send({ type: "log", line });
        const m = STAGE_RE.exec(line.trim());
        if (m) send({ type: "stage", index: Number(m[1]), total: Number(m[2]), title: m[3].trim() });
      }
    };
    let bufOut = "";
    let bufErr = "";
    child.stdout.on("data", (c) => {
      bufOut += c.toString("utf8");
      const lines = bufOut.split("\n");
      bufOut = lines.pop() ?? "";
      if (lines.length) onLine(lines.join("\n"));
    });
    child.stderr.on("data", (c) => {
      bufErr += c.toString("utf8");
      const lines = bufErr.split("\n");
      bufErr = lines.pop() ?? "";
      if (lines.length) onLine(lines.join("\n"));
    });
    child.on("error", (err) => {
      send({ type: "log", line: `Failed to start wizard: ${err instanceof Error ? err.message : String(err)}` });
    });
    child.on("close", (code) => {
      if (bufOut.trim()) onLine(bufOut);
      if (bufErr.trim()) onLine(bufErr);
      if (run.killTimer) clearTimeout(run.killTimer);
      if (activeRun === run) activeRun = null;
      send({ type: "done", code: typeof code === "number" ? code : -1 });
      if (!res.writableEnded) res.end();
    });
    // Client went away mid-run: stop the wizard rather than letting it mutate
    // the machine unattended (the UI has an explicit Stop button for this).
    res.on("close", () => {
      if (activeRun === run && !child.killed) stopChild(run);
    });
  });
}

function stopChild(run) {
  try {
    run.child.kill("SIGTERM");
  } catch {
    return;
  }
  run.killTimer = setTimeout(() => {
    try {
      run.child.kill("SIGKILL");
    } catch {
      // already gone
    }
  }, 2_000);
  run.killTimer.unref?.();
}

function handleStop(res) {
  const running = activeRun !== null;
  if (running) stopChild(activeRun);
  sendJson(res, 200, { ok: true, stopped: running });
}

// ── static wizard files ─────────────────────────────────────────────────

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function serveStatic(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }
  if (!existsSync(DIST_DIR)) {
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Setup wizard UI is not built yet. Run: pnpm --filter @hermes365/setup-ui build\n");
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? "/", "http://127.0.0.1").pathname);
  } catch {
    sendJson(res, 400, { error: "Bad path" });
    return;
  }
  const relative = pathname.replace(/^\/+/, "");
  let filePath = resolve(DIST_DIR, relative);
  if (!filePath.startsWith(resolve(DIST_DIR) + sep) && filePath !== resolve(DIST_DIR)) {
    sendJson(res, 404, { error: "Not found" });
    return;
  }
  if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
    // SPA fallback for extensionless routes.
    if (!extname(relative)) filePath = join(DIST_DIR, "index.html");
    else {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
  }
  const type = CONTENT_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
  res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache", ...SECURITY_HEADERS });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  res.end(readFileSync(filePath));
}

// ── server ──────────────────────────────────────────────────────────────

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (url.pathname.startsWith("/api/")) {
    if (!tokenOk(req)) {
      sendJson(res, 401, { error: "unauthorized" });
      return;
    }
    if (url.pathname === "/api/state" && req.method === "GET") {
      const fresh = url.searchParams.get("fresh") === "1";
      if (!fresh && stateCache && Date.now() - stateCache.at < 3_000) {
        sendJson(res, 200, stateCache.state);
        return;
      }
      collectState()
        .then((state) => {
          stateCache = { at: Date.now(), state };
          sendJson(res, 200, state);
        })
        .catch((err) => sendJson(res, 500, { error: err instanceof Error ? err.message : "state collection failed" }));
      return;
    }
    if (url.pathname === "/api/run" && req.method === "POST") {
      handleRun(req, res);
      return;
    }
    if (url.pathname === "/api/stop" && req.method === "POST") {
      handleStop(res);
      return;
    }
    sendJson(res, 404, { error: "Not found" });
    return;
  }
  serveStatic(req, res);
});

server.listen(args.port, "127.0.0.1", () => {
  const actualPort = server.address().port;
  // Token in the fragment (audit SEC-7): fragments are never sent to a
  // server or written to server/proxy logs; the SPA strips it on load.
  const launchUrl = `http://127.0.0.1:${actualPort}/#token=${TOKEN}`;
  console.log(`Hermes 365 setup wizard: ${launchUrl}`);
  if (args.open) {
    const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
    const cmdArgs = process.platform === "win32" ? ["/c", "start", "", launchUrl] : [launchUrl];
    try {
      spawn(cmd, cmdArgs, { stdio: "ignore", detached: true }).unref();
    } catch {
      // --open is best-effort; the URL above is the fallback.
    }
  }
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (activeRun) stopChild(activeRun);
    // Break keep-alive sockets so close() cannot hang on idle clients, and
    // keep the force-exit timer referenced so exit is guaranteed.
    server.closeAllConnections?.();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3_000);
  });
}
