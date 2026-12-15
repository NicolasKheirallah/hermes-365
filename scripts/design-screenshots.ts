/**
 * Design QA screenshots: boots the real integration service (built dist
 * required; run `pnpm build` first) on a scratch port, drives the served
 * SPA with the same mocked /api/v1 fixtures as tests/e2e, and captures the
 * main surfaces at responsive widths in light + dark schemes.
 *
 * Usage: pnpm build && npx tsx scripts/design-screenshots.ts [outDir]
 * Output defaults to /tmp/hermes365-design-shots (override with argv[2]).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type BrowserContext } from "@playwright/test";
import { mockApi } from "../tests/e2e/fixtures.js";

const PORT = 4186;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.argv[2] ?? join(tmpdir(), "hermes365-design-shots");
mkdirSync(OUT, { recursive: true });

const env: Record<string, string> = {
  ...process.env,
  HERMES365_HOST: "127.0.0.1",
  HERMES365_PORT: String(PORT),
  HERMES365_LOCAL_DIAG_PORT: "4187",
  HERMES365_DB_PATH: join(tmpdir(), `hermes365-shots-${process.pid}.db`),
  HERMES365_PUBLIC_BASE_URL: "https://shots.example.ts.net",
  HERMES_HOME: join(tmpdir(), "hermes365-shots-home"),
  HERMES_GATEWAY_URL: "http://127.0.0.1:9",
  HERMES_API_SERVER_KEY: "e2e-key-at-least-16-chars",
  ENTRA_TENANT_ID: "11111111-1111-1111-1111-111111111111",
  ENTRA_CLIENT_ID: "22222222-2222-2222-2222-222222222222",
  ALLOWED_TENANT_ID: "11111111-1111-1111-1111-111111111111",
  ALLOWED_USER_OIDS: "33333333-3333-3333-3333-333333333333",
  BOT_APP_ID: "22222222-2222-2222-2222-222222222222",
  BOT_APP_PASSWORD: "e2e-bot-password",
  BOT_TENANT_ID: "11111111-1111-1111-1111-111111111111",
  TUNNEL_PROVIDER: "none",
  HERMES365_LOG_LEVEL: "error",
};

async function waitForHealth(server: ChildProcess): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw new Error(`server exited early with ${server.exitCode}`);
    try {
      const res = await fetch(`${BASE}/healthz`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("server did not become healthy");
}

interface ShotSpec {
  file: string;
  width: number;
  scheme: "light" | "dark";
  hash: string;
  settleText?: string;
  zeroAgents?: boolean;
}

const shots: ShotSpec[] = [];
for (const scheme of ["light", "dark"] as const) {
  // 640px CSS width ≈ 1280px viewport at 200% browser zoom.
  for (const width of [375, 640, 768, 1280, 1920]) {
    shots.push({ file: `home-${width}-${scheme}.png`, width, scheme, hash: "home", settleText: "What should your agents work on?" });
  }
  shots.push({ file: `agents-1280-${scheme}.png`, width: 1280, scheme, hash: "agents", settleText: "Documentation Writer" });
  shots.push({ file: `agents-375-${scheme}.png`, width: 375, scheme, hash: "agents", settleText: "Documentation Writer" });
  shots.push({ file: `approvals-1280-${scheme}.png`, width: 1280, scheme, hash: "approvals", settleText: "Push release tag" });
  shots.push({ file: `chief-1280-${scheme}.png`, width: 1280, scheme, hash: "chief" });
  shots.push({ file: `projects-1280-${scheme}.png`, width: 1280, scheme, hash: "projects", settleText: "Fixture Project" });
  shots.push({ file: `projects-375-${scheme}.png`, width: 375, scheme, hash: "projects", settleText: "Fixture Project" });
  shots.push({ file: `kanban-1280-${scheme}.png`, width: 1280, scheme, hash: "kanban", settleText: "Each project bound to its own Hermes board" });
  shots.push({ file: `kanban-375-${scheme}.png`, width: 375, scheme, hash: "kanban", settleText: "Each project bound to its own Hermes board" });
  shots.push({ file: `kanban-2560-${scheme}.png`, width: 2560, scheme, hash: "kanban", settleText: "Each project bound to its own Hermes board" });
  shots.push({ file: `agents-2560-${scheme}.png`, width: 2560, scheme, hash: "agents", settleText: "Filter by name, skill, or model" });
  shots.push({ file: `capabilities-2560-${scheme}.png`, width: 2560, scheme, hash: "capabilities", settleText: "Skills (1)" });
  shots.push({ file: `projects-2560-${scheme}.png`, width: 2560, scheme, hash: "projects", settleText: "Fixture Project" });
  shots.push({ file: `approvals-2560-${scheme}.png`, width: 2560, scheme, hash: "approvals", settleText: "Push release tag" });
  if (scheme === "light") {
    // 375px sweep for the remaining views (mobile Teams pane coverage)
    shots.push({ file: `approvals-375-${scheme}.png`, width: 375, scheme, hash: "approvals", settleText: "Push release tag" });
    shots.push({ file: `capabilities-375-${scheme}.png`, width: 375, scheme, hash: "capabilities", settleText: "Skills (1)" });
    shots.push({ file: `knowledge-375-${scheme}.png`, width: 375, scheme, hash: "knowledge", settleText: "Ship on Fridays" });
    shots.push({ file: `automations-375-${scheme}.png`, width: 375, scheme, hash: "automations", settleText: "Nightly fixture" });
    shots.push({ file: `notifications-375-${scheme}.png`, width: 375, scheme, hash: "notifications", settleText: "approval.approved" });
    shots.push({ file: `diagnostics-375-${scheme}.png`, width: 375, scheme, hash: "diagnostics", settleText: "Database Integrity" });
    shots.push({ file: `chief-375-${scheme}.png`, width: 375, scheme, hash: "chief" });
  }
  shots.push({ file: `capabilities-1280-${scheme}.png`, width: 1280, scheme, hash: "capabilities" });
  shots.push({ file: `diagnostics-1280-${scheme}.png`, width: 1280, scheme, hash: "diagnostics", settleText: "Database Integrity" });
}

// Zero-agent first run: empty states with no discovered profiles.
shots.push({ file: "zero-home-375-light.png", width: 375, scheme: "light", hash: "home", zeroAgents: true, settleText: "No agent profiles discovered yet" });
shots.push({ file: "zero-agents-1280-light.png", width: 1280, scheme: "light", hash: "agents", zeroAgents: true, settleText: "No agents discovered yet" });
shots.push({ file: "zero-home-1280-light.png", width: 1280, scheme: "light", hash: "home", zeroAgents: true, settleText: "No agent profiles discovered yet" });

async function overrideZeroAgents(page: import("@playwright/test").Page): Promise<void> {
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  const now = new Date().toISOString();
  const zero = (value: number) => ({ value, unit: "count", provenance: "measured", observedAt: now });
  await page.route("**/api/v1/health", (r) =>
    r.fulfill(
      json({
        status: "healthy",
        serviceVersion: "0.1.0",
        hermes: {
          hermesVersion: "0.23.1",
          gatewayReachable: true,
          runsApi: true,
          profileMultiplexing: true,
          roomGrants: false,
          kanbanCli: true,
          projectsCli: true,
          jobsApi: false,
          teammatesPlugin: false,
          runUnknownResolution: false,
          probedAt: now,
        },
        tunnel: { provider: "none", connected: false, publicUrl: null, lastCheckedAt: now },
        discoveredAgentsCount: zero(0),
        pendingApprovalsCount: zero(0),
        activeRunsCount: zero(0),
        checkedAt: now,
        dbIntegrity: { ok: true, issueCount: 0, checkedAt: now },
        tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, runsObserved: 0, provenance: "unavailable", observedAt: now, note: "" },
      }),
    ),
  );
  await page.route("**/api/v1/agents", (r) => r.fulfill(json({ agents: [] })));
  await page.route("**/api/v1/projects", (r) => r.fulfill(json({ projects: [] })));
  await page.route("**/api/v1/approvals", (r) => r.fulfill(json({ approvals: [] })));
  await page.route("**/api/v1/audit", (r) => r.fulfill(json({ events: [] })));
}

const server = spawn("node", ["services/integration/dist/index.js"], { env, stdio: "pipe" });
server.stderr?.on("data", (d: Buffer) => process.stderr.write(`[server] ${d}`));

try {
  await waitForHealth(server);
  const browser = await chromium.launch();
  const contexts = new Map<string, BrowserContext>();
  for (const shot of shots) {
    const key = `${shot.width}-${shot.scheme}`;
    let ctx = contexts.get(key);
    if (!ctx) {
      ctx = await browser.newContext({
        viewport: { width: shot.width, height: 900 },
        colorScheme: shot.scheme,
        reducedMotion: "reduce",
      });
      contexts.set(key, ctx);
    }
    const page = await ctx.newPage();
    await mockApi(page);
    if (shot.zeroAgents) await overrideZeroAgents(page);
    await page.goto(`${BASE}/app/#${shot.hash}`);
    if (shot.settleText) {
      await page.getByText(shot.settleText).first().waitFor({ state: "visible", timeout: 15000 }).catch(() => undefined);
    } else {
      await page.waitForTimeout(1200);
    }
    await page.waitForTimeout(400);
    const path = join(OUT, shot.file);
    await page.screenshot({ path, fullPage: false });
    console.log(`shot ${path}`);
    await page.close();
  }

  // High-contrast theme: drive the real Diagnostics appearance toggle
  // (themeMode state lives in the shell, so it carries across views).
  {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      colorScheme: "light",
      reducedMotion: "reduce",
    });
    const page = await ctx.newPage();
    await mockApi(page);
    await page.goto(`${BASE}/app/#diagnostics`);
    await page.getByText("Database Integrity").first().waitFor({ state: "visible", timeout: 15000 }).catch(() => undefined);
    await page.getByRole("button", { name: "High Contrast" }).click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(OUT, "diagnostics-1280-hc.png") });
    console.log(`shot ${join(OUT, "diagnostics-1280-hc.png")}`);
    await page.goto(`${BASE}/app/#home`);
    await page.getByText("What should your agents work on?").first().waitFor({ state: "visible", timeout: 15000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(OUT, "home-1280-hc.png") });
    console.log(`shot ${join(OUT, "home-1280-hc.png")}`);
    // Shortcuts dialog via the topbar button.
    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    await page.getByText("Keyboard shortcuts").first().waitFor({ state: "visible", timeout: 10000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(OUT, "shortcuts-1280-light.png") });
    console.log(`shot ${join(OUT, "shortcuts-1280-light.png")}`);
    // Compact density via the Diagnostics Appearance toggle (close the
    // shortcuts dialog first or its backdrop intercepts the goto/clicks).
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    await page.goto(`${BASE}/app/#diagnostics`);
    await page.getByText("Database Integrity").first().waitFor({ state: "visible", timeout: 15000 }).catch(() => undefined);
    await page.getByRole("button", { name: "Compact", exact: true }).click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(OUT, "diagnostics-1280-compact.png") });
    console.log(`shot ${join(OUT, "diagnostics-1280-compact.png")}`);
    await page.close();
    await ctx.close();
  }

  await browser.close();
  console.log(`done: ${shots.length} screenshots in ${OUT}`);
} finally {
  server.kill("SIGTERM");
}
