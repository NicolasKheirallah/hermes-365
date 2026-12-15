/**
 * Documentation screenshots: boots the real integration service (built dist
 * required; run `pnpm build` first) on a scratch port, drives the served SPA
 * with the same mocked /api/v1 fixtures as tests/e2e, and captures every page
 * (light + dark desktop, light mobile pane) plus key function surfaces
 * (command palette, shortcuts dialog, model picker, Kanban task drawer,
 * SharePoint browser) into docs/assets/ for the README gallery.
 *
 * Usage: pnpm build && npx tsx scripts/docs-screenshots.ts [outDir]
 * Output defaults to docs/assets (override with argv[2]).
 *
 * All captures use fixture data only (tests/e2e/fixtures.ts); no live
 * tenant, tunnel, or machine is involved.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type BrowserContext, type Page } from "@playwright/test";
import { mockApi, seedGraphTokenCache } from "../tests/e2e/fixtures.js";

const PORT = 4189;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.argv[2] ?? join(process.cwd(), "docs", "assets");
mkdirSync(OUT, { recursive: true });

const env: Record<string, string> = {
  ...process.env,
  HERMES365_HOST: "127.0.0.1",
  HERMES365_PORT: String(PORT),
  HERMES365_LOCAL_DIAG_PORT: "4190",
  HERMES365_DB_PATH: join(tmpdir(), `hermes365-docs-shots-${process.pid}.db`),
  // Matches the seeded MSAL scopes in tests/e2e/fixtures.ts so the
  // SharePoint browser function shot can acquire a fixture Graph token.
  HERMES365_PUBLIC_BASE_URL: "https://e2e.example.ts.net",
  HERMES_HOME: join(tmpdir(), `hermes365-docs-shots-home-${process.pid}`),
  HERMES_GATEWAY_URL: "http://127.0.0.1:9",
  HERMES_API_SERVER_KEY: "e2e-key-at-least-16-chars",
  ENTRA_TENANT_ID: "11111111-1111-1111-1111-111111111111",
  ENTRA_CLIENT_ID: "22222222-2222-2222-2222-222222222222",
  ALLOWED_TENANT_ID: "11111111-1111-1111-1111-111111111111",
  ALLOWED_USER_OIDS: "33333333-3333-3333-3333-3333-333333333333",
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

interface ViewSpec {
  stem: string;
  /** URL path+hash under BASE, e.g. "/app/#home". */
  url: string;
  settleText?: string;
}

/** Hash-routed workspace views (standalone app keeps the rail). */
const hashViews: ViewSpec[] = [
  { stem: "home", url: "/app/#home", settleText: "What should your agents work on?" },
  { stem: "chief", url: "/app/#chief", settleText: "Chief of Staff" },
  { stem: "projects", url: "/app/#projects", settleText: "Fixture Project" },
  { stem: "agents", url: "/app/#agents", settleText: "Documentation Writer" },
  { stem: "capabilities", url: "/app/#capabilities", settleText: "Planning" },
  { stem: "kanban", url: "/app/#kanban", settleText: "Fixture task for proj-1" },
  { stem: "conversation", url: "/app/#conversation", settleText: "Chief of Staff" },
  { stem: "approvals", url: "/app/#approvals", settleText: "Push release tag" },
  { stem: "knowledge", url: "/app/#knowledge", settleText: "Ship on Fridays" },
  { stem: "automations", url: "/app/#automations", settleText: "Nightly fixture" },
  { stem: "notifications", url: "/app/#notifications", settleText: "approval.approved" },
  { stem: "diagnostics", url: "/app/#diagnostics", settleText: "Database Integrity" },
];

/** Path-routed surfaces (also captured light + dark). */
const pathViews: ViewSpec[] = [
  { stem: "runs", url: "/app/runs/run-1?profile=chief-of-staff", settleText: "Fixture run output" },
  { stem: "channel-config", url: "/app/channel-config", settleText: "Fixture Project" },
];

const failures: string[] = [];
let shotCount = 0;

async function settle(page: Page, settleText?: string): Promise<void> {
  if (settleText) {
    await page
      .getByText(settleText)
      .first()
      .waitFor({ state: "visible", timeout: 12000 })
      .catch(() => undefined);
  } else {
    await page.waitForTimeout(1200);
  }
  await page.waitForTimeout(400);
}

async function shot(page: Page, file: string): Promise<void> {
  const path = join(OUT, file);
  await page.screenshot({ path, fullPage: false });
  shotCount++;
  console.log(`shot ${path}`);
}

const server = spawn("node", ["services/integration/dist/index.js"], { env, stdio: "pipe" });
server.stderr?.on("data", (d: Buffer) => process.stderr.write(`[server] ${d}`));

try {
  await waitForHealth(server);
  const browser = await chromium.launch();
  const contexts = new Map<string, BrowserContext>();
  const getContext = async (width: number, scheme: "light" | "dark"): Promise<BrowserContext> => {
    const key = `${width}-${scheme}`;
    let ctx = contexts.get(key);
    if (!ctx) {
      ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        reducedMotion: "reduce",
      });
      contexts.set(key, ctx);
    }
    return ctx;
  };

  // Every page: desktop light + dark, mobile-pane light.
  for (const view of [...hashViews, ...pathViews]) {
    for (const [suffix, width, scheme] of [
      ["", 1280, "light"],
      ["-dark", 1280, "dark"],
      ["-mobile", 375, "light"],
    ] as const) {
      try {
        const ctx = await getContext(width, scheme);
        const page = await ctx.newPage();
        await mockApi(page);
        await page.goto(`${BASE}${view.url}`);
        await settle(page, view.settleText);
        await shot(page, `${view.stem}${suffix}.png`);
        await page.close();
      } catch (err) {
        failures.push(`${view.stem}${suffix}: ${String(err)}`);
        console.error(`FAILED ${view.stem}${suffix}`, err);
      }
    }
  }

  // Function surfaces (desktop light).
  const fn = async (name: string, run: (page: Page) => Promise<void>): Promise<void> => {
    try {
      const ctx = await getContext(1280, "light");
      const page = await ctx.newPage();
      await mockApi(page);
      await run(page);
      await shot(page, `${name}.png`);
      await page.close();
    } catch (err) {
      failures.push(`${name}: ${String(err)}`);
      console.error(`FAILED ${name}`, err);
    }
  };

  await fn("command-palette", async (page) => {
    await page.goto(`${BASE}/app/#home`);
    await settle(page, "What should your agents work on?");
    await page.getByRole("button", { name: /Search agents, projects, or views/i }).click();
    const combobox = page.getByRole("combobox", { name: /Command palette search/i });
    await combobox.waitFor({ state: "visible", timeout: 10000 });
    await combobox.fill("cos");
    await page.getByRole("option", { name: /Chief of Staff/ }).first().waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(400);
  });

  await fn("shortcuts-dialog", async (page) => {
    await page.goto(`${BASE}/app/#home`);
    await settle(page, "What should your agents work on?");
    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    await page.getByText("Keyboard shortcuts").first().waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(400);
  });

  await fn("model-picker", async (page) => {
    // Shared fixtures do not mock models/options; register a docs-only
    // override after mockApi (last route registered wins in Playwright).
    await page.route("**/api/v1/models/options**", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          providers: [
            { slug: "test", name: "Fixture provider", is_current: true, authenticated: true, models: ["test-model", "test-model-2"] },
          ],
        }),
      }),
    );
    await page.goto(`${BASE}/app/#chief`);
    await settle(page, "Chief of Staff");
    const trigger = page
      .getByRole("button", { name: /test-model|change model|switch model/i })
      .first();
    if (await trigger.isVisible().catch(() => false)) {
      await trigger.click();
    } else {
      await page.goto(`${BASE}/app/#agents`);
      await settle(page, "Documentation Writer");
      await page
        .getByRole("button", { name: /test-model|change model|switch model/i })
        .first()
        .click({ timeout: 8000 });
    }
    await page.getByText(/Change Model:/).first().waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(600);
  });

  await fn("kanban-task", async (page) => {
    await page.goto(`${BASE}/app/#kanban`);
    await settle(page, "Fixture task for proj-1");
    await page.getByText("Fixture task for proj-1").first().click();
    await page.waitForTimeout(1000);
  });

  await fn("knowledge-sharepoint", async (page) => {
    await seedGraphTokenCache(page);
    await page.goto(`${BASE}/app/#knowledge`);
    await settle(page, "Ship on Fridays");
    await page.getByRole("tab", { name: /SharePoint/ }).click();
    await page.getByText("Reports", { exact: true }).waitFor({ state: "visible", timeout: 20000 });
    await page.waitForTimeout(500);
  });

  await browser.close();
  console.log(`done: ${shotCount} screenshots in ${OUT}`);
  if (failures.length > 0) {
    console.log(`failures (${failures.length}):`);
    for (const f of failures) console.log(`  - ${f}`);
  }
} finally {
  server.kill("SIGTERM");
}
