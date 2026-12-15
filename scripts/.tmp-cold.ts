/**
 * TEMP cold-start probe — DELETE after run. Read-only timing breakdown.
 * Boots built integration dist on 4291 (design-screenshots env), mockApi ONLY
 * (no seedGraphTokenCache), Chromium light fresh contexts 1280x900.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page, type Request, type Response } from "@playwright/test";
import { mockApi } from "../tests/e2e/fixtures.js";

const PORT = 4291;
const BASE = `http://127.0.0.1:${PORT}`;
const URL = `${BASE}/app/#home`;

const env: Record<string, string> = {
  ...process.env,
  HERMES365_HOST: "127.0.0.1",
  HERMES365_PORT: String(PORT),
  HERMES365_LOCAL_DIAG_PORT: "4292",
  HERMES365_DB_PATH: join(tmpdir(), `hermes365-cold-${process.pid}.db`),
  HERMES365_PUBLIC_BASE_URL: "https://shots.example.ts.net",
  HERMES_HOME: join(tmpdir(), "hermes365-cold-home"),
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
    if (server.exitCode !== null) throw new Error(`server exited early ${server.exitCode}`);
    try {
      const res = await fetch(`${BASE}/healthz`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("server not healthy");
}

interface ReqRec {
  url: string;
  method: string;
  resourceType: string;
  startWall: number;
  endWall: number | null;
  status: number | null;
  failed: string | null;
}

interface RunSink {
  reqs: ReqRec[];
  byReq: Map<Request, ReqRec>;
  consoleAll: { type: string; text: string; wall: number }[];
  pageErrors: string[];
}

const sink: RunSink = { reqs: [], byReq: new Map(), consoleAll: [], pageErrors: [] };
let active: RunSink = sink;

function attach(page: Page): void {
  page.on("request", (req) => {
    const rec: ReqRec = {
      url: req.url(),
      method: req.method(),
      resourceType: req.resourceType(),
      startWall: Date.now(),
      endWall: null,
      status: null,
      failed: null,
    };
    active.reqs.push(rec);
    active.byReq.set(req, rec);
  });
  page.on("response", (res: Response) => {
    const rec = active.byReq.get(res.request());
    if (rec) {
      rec.endWall = Date.now();
      rec.status = res.status();
    }
  });
  page.on("requestfailed", (req) => {
    const rec = active.byReq.get(req);
    if (rec) {
      rec.endWall = Date.now();
      rec.failed = req.failure()?.errorText ?? "failed";
    }
  });
  page.on("console", (msg) => {
    active.consoleAll.push({ type: msg.type(), text: msg.text(), wall: Date.now() });
  });
  page.on("pageerror", (err) => {
    active.pageErrors.push(String(err?.stack ?? err));
  });
}

const INIT_SCRIPT = () => {
  const w = window as unknown as { __coldMarks: Record<string, number | null> };
  w.__coldMarks = { heading: null, gatewayOnline: null, agentName: null, counts2Agents: null, skeletonGone: null, chiefOrWriter: null };
  const marks = w.__coldMarks as Record<string, number | null>;
  const details: Record<string, string> = {};
  (w as unknown as { __coldDetail: Record<string, string> }).__coldDetail = details;
  function visible(el: Element | null): boolean {
    if (!el) return false;
    const r = (el as HTMLElement).getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const cs = getComputedStyle(el as HTMLElement);
    return cs.display !== "none" && cs.visibility !== "hidden";
  }
  function textVisible(substr: string): boolean {
    if (!document.body) return false;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n: Node | null;
    while ((n = walker.nextNode())) {
      if ((n.nodeValue ?? "").includes(substr)) {
        const p = n.parentElement;
        if (p && visible(p)) return true;
      }
    }
    return false;
  }
  function tick(): void {
    const now = performance.now();
    try {
      if (marks.heading === null) {
        const hs = Array.from(document.querySelectorAll("h1,h2,[role='heading']"));
        const hit = hs.find((el) => (el.textContent ?? "").includes("What should your agents work on?") && visible(el));
        if (hit) marks.heading = now;
      }
      if (marks.gatewayOnline === null && textVisible("Gateway Online")) marks.gatewayOnline = now;
      if (marks.agentName === null) {
        for (const name of ["Documentation Writer", "Chief of Staff"]) {
          if (textVisible(name)) {
            marks.agentName = now;
            details.agentName = name;
            break;
          }
        }
      }
      if (document.body) {
        const norm = (document.body.innerText ?? "").replace(/\s+/g, " ");
        if (marks.counts2Agents === null && /\b2 agents\b/.test(norm)) marks.counts2Agents = now;
        if (marks.skeletonGone === null && marks.heading !== null && !norm.includes("Loading live counts")) {
          marks.skeletonGone = now;
        }
      }
    } catch {}
  }
  tick();
  window.setInterval(tick, 10);
};

interface RunResult {
  label: string;
  timeOrigin: number;
  marks: Record<string, number | null>;
  detail: Record<string, string>;
  navTiming: Record<string, unknown> | null;
  resources: { name: string; startTime: number; duration: number; responseEnd: number; transferSize: number }[];
  reqs: { url: string; method: string; resourceType: string; startRel: number; endRel: number | null; dur: number | null; status: number | null; failed: string | null }[];
  consoleErrors: string[];
  consoleWarnings: string[];
  pageErrors: string[];
  localStorageKeys: string[];
  wallDurMs: number;
}

async function doGoto(page: Page, label: string): Promise<RunResult> {
  const runSink: RunSink = { reqs: [], byReq: new Map(), consoleAll: [], pageErrors: [] };
  active = runSink;
  const wallStart = Date.now();
  await page.goto(URL, { waitUntil: "commit", timeout: 60000 });
  // Poll in-page marks until all key marks present or 30s deadline.
  const deadline = Date.now() + 30000;
  let marks: Record<string, number | null> = {};
  let detail: Record<string, string> = {};
  while (Date.now() < deadline) {
    try {
      const got = await page.evaluate(() => {
        const w = window as unknown as { __coldMarks?: Record<string, number | null>; __coldDetail?: Record<string, string> };
        return { marks: w.__coldMarks ?? {}, detail: w.__coldDetail ?? {} };
      });
      marks = got.marks;
      detail = got.detail;
      if (marks.heading != null && marks.gatewayOnline != null && marks.counts2Agents != null) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 25));
  }
  await page.waitForTimeout(1500);
  const perf = await page
    .evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      const resources = performance
        .getEntriesByType("resource")
        .map((e) => ({
          name: e.name,
          startTime: Math.round(e.startTime),
          duration: Math.round(e.duration),
          responseEnd: Math.round(e.responseEnd),
          transferSize: (e as PerformanceResourceTiming).transferSize ?? 0,
        }))
        .sort((a, b) => b.duration - a.duration)
        .slice(0, 12);
      const keys = Object.keys(window.localStorage);
      return {
        timeOrigin: performance.timeOrigin,
        navTiming: nav
          ? {
              responseStart: Math.round(nav.responseStart),
              responseEnd: Math.round(nav.responseEnd),
              domContentLoadedEventEnd: Math.round(nav.domContentLoadedEventEnd),
              loadEventEnd: Math.round(nav.loadEventEnd),
              duration: Math.round(nav.duration),
            }
          : null,
        resources,
        keys,
      };
    })
    .catch(() => ({ timeOrigin: wallStart, navTiming: null as Record<string, unknown> | null, resources: [] as RunResult["resources"], keys: [] as string[] }));
  // final marks refresh
  try {
    const got = await page.evaluate(() => {
      const w = window as unknown as { __coldMarks?: Record<string, number | null>; __coldDetail?: Record<string, string> };
      return { marks: w.__coldMarks ?? {}, detail: w.__coldDetail ?? {} };
    });
    marks = got.marks;
    detail = got.detail;
  } catch {}
  const to = perf.timeOrigin;
  const reqs = runSink.reqs.map((r) => ({
    url: r.url,
    method: r.method,
    resourceType: r.resourceType,
    startRel: r.startWall - to,
    endRel: r.endWall ? r.endWall - to : null,
    dur: r.endWall ? r.endWall - r.startWall : null,
    status: r.status,
    failed: r.failed,
  }));
  return {
    label,
    timeOrigin: to,
    marks,
    detail,
    navTiming: perf.navTiming,
    resources: perf.resources,
    reqs,
    consoleErrors: runSink.consoleAll.filter((c) => c.type === "error").map((c) => c.text),
    consoleWarnings: runSink.consoleAll.filter((c) => c.type === "warning").map((c) => c.text),
    pageErrors: runSink.pageErrors,
    localStorageKeys: perf.keys,
    wallDurMs: Date.now() - wallStart,
  };
}

function shortUrl(u: string): string {
  try {
    const x = new URL(u);
    return x.pathname + x.search;
  } catch {
    return u;
  }
}

function summarize(r: RunResult): void {
  const apiReqs = r.reqs.filter((x) => x.url.includes("/api/v1/"));
  const appConfig = r.reqs.find((x) => x.url.includes("/app-config.json"));
  const health = r.reqs.find((x) => x.url.includes("/api/v1/health"));
  const firstApi = apiReqs[0] ?? null;
  const firstData = apiReqs.find((x) => !x.url.includes("/api/v1/health") && !x.url.includes("/api/v1/events")) ?? null;
  const completed = r.reqs.filter((x) => x.dur != null);
  const longest = completed.length ? [...completed].sort((a, b) => (b.dur ?? 0) - (a.dur ?? 0))[0] : null;
  console.log(`\n===== RUN ${r.label} =====`);
  console.log(`navTiming=${JSON.stringify(r.navTiming)} wallDur=${r.wallDurMs}ms lsKeys=${JSON.stringify(r.localStorageKeys)}`);
  console.log(
    `MARKS(rel navigationStart ms) heading=${r.marks.heading} gatewayOnline=${r.marks.gatewayOnline} agentName=${r.marks.agentName} (${r.detail.agentName ?? "-"}) counts2Agents=${r.marks.counts2Agents} skeletonGone=${r.marks.skeletonGone}`,
  );
  console.log(
    `app-config: start=${appConfig?.startRel ?? "—"} end=${appConfig?.endRel ?? "—"} dur=${appConfig?.dur ?? "—"} status=${appConfig?.status ?? "—"}`,
  );
  console.log(
    `health: start=${health?.startRel ?? "—"} end=${health?.endRel ?? "—"} dur=${health?.dur ?? "—"} status=${health?.status ?? "—"}`,
  );
  console.log(
    `firstApi: ${firstApi ? `${shortUrl(firstApi.url)} start=${firstApi.startRel} end=${firstApi.endRel} status=${firstApi.status}` : "none"}`,
  );
  console.log(
    `firstData(no health/events): ${firstData ? `${shortUrl(firstData.url)} start=${firstData.startRel} end=${firstData.endRel} status=${firstData.status}` : "none"}`,
  );
  console.log(
    `longestCompleted: ${longest ? `${shortUrl(longest.url)} dur=${longest.dur} start=${longest.startRel} end=${longest.endRel} status=${longest.status} failed=${longest.failed}` : "none"}`,
  );
  console.log(`-- ALL REQUESTS (startRel order) --`);
  for (const q of [...r.reqs].sort((a, b) => a.startRel - b.startRel)) {
    console.log(
      `  start=${q.startRel} end=${q.endRel ?? "open"} dur=${q.dur ?? "—"} ${q.method} ${q.status ?? (q.failed ? "FAIL" : "?")} ${q.resourceType} ${q.url.startsWith("http://127.0.0.1") ? shortUrl(q.url) : q.url}${q.failed ? ` failed=${q.failed}` : ""}`,
    );
  }
  console.log(`-- RESOURCE TIMING top12 by duration --`);
  for (const e of r.resources) console.log(`  dur=${e.duration} start=${e.startTime} end=${e.responseEnd} size=${e.transferSize} ${e.name.startsWith("http://127.0.0.1") ? shortUrl(e.name) : e.name}`);
  console.log(`-- CONSOLE ERRORS (${r.consoleErrors.length}) --`);
  for (const c of r.consoleErrors) console.log(`  ERR: ${c}`);
  console.log(`-- CONSOLE WARNINGS (${r.consoleWarnings.length}) --`);
  for (const c of r.consoleWarnings.slice(0, 20)) console.log(`  WARN: ${c}`);
  console.log(`-- PAGE ERRORS (${r.pageErrors.length}) --`);
  for (const c of r.pageErrors) console.log(`  PAGEERR: ${c}`);
}

function median(nums: number[]): string {
  const s = [...nums].sort((a, b) => a - b);
  if (!s.length) return "n/a";
  const m = s.length % 2 ? s[(s.length - 1) / 2] : Math.round(((s[s.length / 2 - 1] ?? 0) + (s[s.length / 2] ?? 0)) / 2);
  return `${m} (min ${s[0]}, max ${s[s.length - 1]}, all=[${s.join(", ")}])`;
}

const server = spawn("node", ["services/integration/dist/index.js"], { env, stdio: "pipe" });
server.stderr?.on("data", (d: Buffer) => process.stderr.write(`[server] ${d}`));

let browser;
try {
  await waitForHealth(server);
  console.log(`server healthy on ${BASE}`);
  browser = await chromium.launch();
  const coldResults: RunResult[] = [];
  let lastPage: Page | null = null;
  let lastCtx: Awaited<ReturnType<typeof browser.newContext>> | null = null;
  for (let i = 1; i <= 3; i++) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
    const page = await ctx.newPage();
    attach(page);
    await page.addInitScript(INIT_SCRIPT);
    await mockApi(page); // mockApi ONLY — no seedGraphTokenCache
    const r = await doGoto(page, `cold-${i}`);
    summarize(r);
    coldResults.push(r);
    if (i < 3) {
      await ctx.close();
    } else {
      lastPage = page;
      lastCtx = ctx;
    }
  }
  // Warm: same context (cold-3), second goto — whatever MSAL cache cold boot created.
  const warm = await doGoto(lastPage!, "warm-1 (same ctx as cold-3, 2nd goto)");
  summarize(warm);
  console.log(`\n===== COLD MEDIAN SUMMARY (n=3) =====`);
  const headings = coldResults.map((r) => r.marks.heading).filter((v): v is number => v != null);
  const gateways = coldResults.map((r) => r.marks.gatewayOnline).filter((v): v is number => v != null);
  const counts = coldResults.map((r) => r.marks.counts2Agents).filter((v): v is number => v != null);
  const firstDatas = coldResults
    .map((r) => r.reqs.find((x) => x.url.includes("/api/v1/") && !x.url.includes("/api/v1/health") && !x.url.includes("/api/v1/events"))?.endRel)
    .filter((v): v is number => v != null);
  const longestDurs = coldResults.map((r) => {
    const c = r.reqs.filter((x) => x.dur != null);
    return c.length ? Math.max(...c.map((x) => x.dur as number)) : null;
  }).filter((v): v is number => v != null);
  console.log(`time-to-heading: ${median(headings)}`);
  console.log(`time-to-gatewayOnline: ${median(gateways)}`);
  console.log(`time-to-first-data(end, excl health/events): ${median(firstDatas)}`);
  console.log(`time-to-counts2Agents: ${median(counts)}`);
  console.log(`longest-single-request-duration: ${median(longestDurs)}`);
  console.log(`warm heading=${warm.marks.heading} gateway=${warm.marks.gatewayOnline} counts=${warm.marks.counts2Agents}`);
  if (lastCtx) await lastCtx.close();
  await browser.close();
} finally {
  server.kill("SIGTERM");
}
