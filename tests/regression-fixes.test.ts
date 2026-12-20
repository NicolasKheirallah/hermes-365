import http from "node:http";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { brotliDecompressSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import {
  AllowlistPolicy,
  computeApprovalPayloadHash,
  EntraJwtVerifier,
  generateApprovalNonce,
  sanitizeForTeams,
} from "@hermes365/auth";
import type { RunStatus } from "@hermes365/contracts";
import { HermesApiError, HermesGatewayClient } from "@hermes365/hermes-client";
import { Hermes365Store } from "@hermes365/persistence";
import { HermesCliBridge } from "@hermes365/project-management";
import { TeamsBotHandler, type ProactiveSender } from "@hermes365/teams-adapter";
import { createIntegrationApp } from "../services/integration/src/app.js";
import { withTtlCache } from "../services/integration/src/routes/context.js";
import { createShutdownHandler } from "../services/integration/src/shutdown.js";
import { reconcileSuspendedDeliveries } from "../services/integration/src/reconciler.js";
import { createApprovalForwarding } from "../services/integration/src/routes/approval-forwarding.js";
import { ConfiguredTunnelProvider } from "../services/integration/src/tunnel.js";

const tenantId = "11111111-1111-1111-1111-111111111111";
const clientId = "22222222-2222-2222-2222-222222222222";
const ownerOid = "33333333-3333-3333-3333-333333333333";
const viewerOid = "44444444-4444-4444-4444-444444444444";
const collaboratorOid = "55555555-5555-5555-5555-555555555555";
const apiKey = "test-hermes-api-server-key-strong-1234";

const live: Array<{ close: () => void }> = [];
afterEach(() => {
  for (const item of live.splice(0)) item.close();
});

async function buildHarness(
  opts: {
    verifyBot?: boolean;
    localDiagToken?: string;
    dbPath?: string;
    runStreamMaxLifetimeMs?: number;
    failApprovalForward?: boolean;
    kanbanWatcherState?: () => { aliveWatches: number; failingBoards: string[]; watchCappedBoards: string[] } | null;
    cliBridge?: HermesCliBridge;
    graphTokenVerifier?: (token: string) => Promise<Record<string, unknown>>;
  } = {},
) {
  const mockHermes = http.createServer((req, res) => {
    if (req.url === "/health/detailed") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", version: "0.23.1" }));
      return;
    }
    if (req.url === "/v1/capabilities") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ runs: true, profile_multiplexing: true, jobs: true }));
      return;
    }
    if (req.method === "POST" && req.url?.includes("/approval")) {
      if (opts.failApprovalForward) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "approval endpoint down" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.url?.includes("/api/jobs")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, id: "job-1" }));
      return;
    }
    if (req.url?.includes("/v1/runs/run-hang/events")) {
      // Pinned stream: one delta, then held open until the client aborts (REL-1 test).
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(`event: delta\ndata: ${JSON.stringify({ type: "delta", text: "stream held open" })}\n\n`);
      req.on("close", () => {
        try {
          res.end();
        } catch {
          /* already closed */
        }
      });
      return;
    }
    if (req.url?.includes("/api/sessions/")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => mockHermes.listen(0, "127.0.0.1", r));
  const mockUrl = `http://127.0.0.1:${(mockHermes.address() as AddressInfo).port}`;

  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  jwk.kid = "reg-test-1";
  const mint = async (oid: string) =>
    new SignJWT({ oid, tid: tenantId, name: "Tester" })
      .setProtectedHeader({ alg: "RS256", kid: "reg-test-1" })
      .setIssuer(`https://login.microsoftonline.com/${tenantId}/v2.0`)
      .setAudience(clientId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey as CryptoKey);
  const ownerToken = await mint(ownerOid);
  const viewerToken = await mint(viewerOid);
  const collaboratorToken = await mint(collaboratorOid);

  const store = new Hermes365Store(opts.dbPath ?? ":memory:");
  const allowlist = new AllowlistPolicy({
    allowedTenantId: tenantId,
    allowedUserOids: [ownerOid, viewerOid, collaboratorOid],
  });
  const jwtVerifier = new EntraJwtVerifier({
    tenantId,
    clientId,
    allowlist,
    jwksResolver: createLocalJWKSet({ keys: [jwk] }),
    roleResolver: (oid) => (oid === viewerOid ? "viewer" : oid === collaboratorOid ? "collaborator" : "owner"),
  });
  const hermesClient = new HermesGatewayClient({
    baseUrl: mockUrl,
    apiServerKey: apiKey,
    cliProbe: async () => false,
  });
  const proactiveSender: ProactiveSender = {
    async send() {
      return { activityId: null };
    },
  };

  const { app, diagApp, botHandler } = createIntegrationApp({
    config: {
      host: "127.0.0.1",
      port: 0,
      localDiagPort: 0,
      publicBaseUrl: "https://mac.tailnet.ts.net",
      hermesHome: "/tmp/unused",
      hermesGatewayUrl: mockUrl,
      hermesApiServerKey: apiKey,
      defaultChiefOfStaffSlug: "chief-of-staff",
      dbPath: opts.dbPath ?? ":memory:",
      entraTenantId: tenantId,
      entraClientId: clientId,
      allowedTenantId: tenantId,
      allowedUserOids: [ownerOid, viewerOid, collaboratorOid],
      botAppId: "",
      botAppPassword: "",
      botTenantId: "",
      tunnelProvider: "none",
      maxConcurrentRuns: 3,
      kanbanWatchMaxBoards: 32,
      approvalTtlSeconds: 3600,
      runStreamMaxLifetimeMs: opts.runStreamMaxLifetimeMs,
      trustProxy: false,
      logLevel: "info",
    },
    store,
    hermesClient,
    jwtVerifier,
    allowlist,
    tunnelProvider: new ConfiguredTunnelProvider("none", "http://127.0.0.1:3978"),
    proactiveSender,
    discoverProfiles: () => [],
    cliBridge: opts.cliBridge,
    localDiagToken: opts.localDiagToken,
    verifyBotRequest: opts.verifyBot ? async () => undefined : undefined,
    // Test-only: fake Graph tokens are unsigned; production verifies RS256
    // signature + tenant issuer via the Entra JWKS (context.ts default).
    verifyGraphToken:
      opts.graphTokenVerifier ??
      (async (token) =>
        JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>),
    getKanbanWatcherState: opts.kanbanWatcherState,
  });

  const server = http.createServer(app);
  const diagServer = http.createServer(diagApp);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => diagServer.listen(0, "127.0.0.1", r));
  live.push({
    close: () => {
      server.close();
      diagServer.close();
      mockHermes.close();
      store.close();
    },
  });
  return {
    store,
    ownerToken,
    viewerToken,
    collaboratorToken,
    collaboratorOid,
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    diagBase: `http://127.0.0.1:${(diagServer.address() as AddressInfo).port}`,
    hermesClient,
    botHandler,
  };
}

describe("Regression fixes (audit SEC/BE/OPS batches)", () => {
  it("fails closed on /api/messages when no Bot verifier is wired (BE-1/SEC-1)", async () => {
    const h = await buildHarness();
    const res = await fetch(`${h.base}/api/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer anything" },
      body: JSON.stringify({ type: "message", text: "hi" }),
    });
    expect(res.status).toBe(503);
  });

  it("makes POST /system/backup reachable and returns only the basename (BE-4/SEC-14)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "h365-reg-"));
    const h = await buildHarness({ dbPath: join(dir, "test.db") });
    const res = await fetch(`${h.base}/api/v1/system/backup`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.ownerToken}` },
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { backupPath: string };
    expect(body.backupPath).not.toContain("/");
    expect(body.backupPath).toMatch(/^hermes365-.*\.db$/);
  });

  it("gates privileged routes to owners (SEC-5)", async () => {
    const h = await buildHarness({ verifyBot: true });
    const viewer = await fetch(`${h.base}/api/v1/system/backup`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.viewerToken}` },
    });
    expect(viewer.status).toBe(403);
    const viewerAgents = await fetch(`${h.base}/api/v1/agents`, {
      headers: { Authorization: `Bearer ${h.viewerToken}` },
    });
    expect(viewerAgents.status).toBe(200);
  });

  it("rejects disallowed browser Origins on /api/v1 (SEC-10)", async () => {
    const h = await buildHarness({ verifyBot: true });
    const evil = await fetch(`${h.base}/api/v1/agents`, {
      headers: { Authorization: `Bearer ${h.ownerToken}`, Origin: "https://evil.example" },
    });
    expect(evil.status).toBe(403);
    const teams = await fetch(`${h.base}/api/v1/agents`, {
      headers: { Authorization: `Bearer ${h.ownerToken}`, Origin: "https://teams.microsoft.com" },
    });
    expect(teams.status).toBe(200);
  });

  it("requires the diag token on loopback diagnostics (SEC-2/BE-20)", async () => {
    const h = await buildHarness({ verifyBot: true, localDiagToken: "diag-test-token-0123456789abcdef" });
    const noAuth = await fetch(`${h.diagBase}/local/diagnostics`);
    expect(noAuth.status).toBe(401);
    const withAuth = await fetch(`${h.diagBase}/local/diagnostics`, {
      headers: { Authorization: "Bearer diag-test-token-0123456789abcdef" },
    });
    expect(withAuth.status).toBe(200);
  });

  it("verifies payload hash at decision time and tracks forwarding outbox (SEC-4/BE-2)", () => {
    const store = new Hermes365Store(":memory:");
    try {
      const fields = {
        runId: "run-1",
        profileSlug: "chief-of-staff",
        actionType: "git_push",
        resourceTarget: "origin/main",
        summary: "Push main",
      };
      const nonce = generateApprovalNonce();
      store.createApprovalRequest({
        id: "appr-reg-1",
        ...fields,
        projectId: null,
        riskLevel: "high",
        payloadHash: computeApprovalPayloadHash(fields),
        nonce,
        requestedBy: "chief-of-staff",
        ttlSeconds: 3600,
      });
      const wrongHash = computeApprovalPayloadHash({ ...fields, summary: "Tampered summary" });
      expect(
        store.decideApprovalAtomic({
          id: "appr-reg-1",
          nonce,
          decision: "approved",
          decidedByOid: ownerOid,
          expectedPayloadHash: wrongHash,
        }),
      ).toBeNull();
      const decided = store.decideApprovalAtomic({
        id: "appr-reg-1",
        nonce,
        decision: "approved",
        decidedByOid: ownerOid,
        expectedPayloadHash: computeApprovalPayloadHash(fields),
      });
      expect(decided?.status).toBe("approved");
      expect(decided?.forwardingStatus).toBe("pending");
      expect(store.listUnforwardedDecisions().map((a) => a.id)).toEqual(["appr-reg-1"]);
      store.markApprovalForwarded("appr-reg-1");
      expect(store.listUnforwardedDecisions()).toEqual([]);
    } finally {
      store.close();
    }
  });

  it("claims planner mappings atomically and releases failed claims (BE-17)", () => {
    const store = new Hermes365Store(":memory:");
    try {
      expect(store.claimPlannerMapping("task-1", "plan-1", "bucket-1")).toBe(true);
      expect(store.claimPlannerMapping("task-1", "plan-1", "bucket-1")).toBe(false);
      store.releasePlannerClaim("task-1");
      expect(store.claimPlannerMapping("task-1", "plan-1", "bucket-1")).toBe(true);
    } finally {
      store.close();
    }
  });

  it("redacts JWTs, AWS keys, generic secrets, and unterminated keys (SEC-7)", () => {
    expect(sanitizeForTeams("token eyJhbGciOiJSUzI1NiJ9.eyJvaWQiOiIxIn0.signaturepart")).toContain("[REDACTED_JWT]");
    expect(sanitizeForTeams("key AKIAIOSFODNN7EXAMPLE end")).toContain("[REDACTED_AWS_KEY]");
    expect(sanitizeForTeams("password=hunter2hunter2 done")).toContain("[REDACTED_SECRET]");
    expect(sanitizeForTeams("-----BEGIN RSA PRIVATE KEY-----\nabc123")).toContain("[REDACTED_PRIVATE_KEY]");
    expect(sanitizeForTeams("keep abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789 as-is")).toContain(
      "abcdef0123",
    );
  });

  it("does not fabricate capabilities when the gateway omits them (BE-7/OPS-04)", async () => {
    const fakeFetch = (async (url: string) => {
      const isCaps = String(url).includes("/v1/capabilities");
      return {
        ok: true,
        status: 200,
        json: async () => (isCaps ? {} : { version: "0.23.1" }),
        text: async () => "",
      } as Response;
    }) as typeof fetch;
    const client = new HermesGatewayClient({
      baseUrl: "http://127.0.0.1:9",
      apiServerKey: apiKey,
      fetchImpl: fakeFetch,
      cliProbe: async () => false,
    });
    const caps = await client.probeCapabilities();
    expect(caps.gatewayReachable).toBe(true);
    expect(caps.runsApi).toBe(false);
    // ADR-0002: for a version-matched (≥0.23.1) gateway the verified route
    // table registers jobs + room-members unconditionally, even though the
    // capabilities payload never advertises them (jobs_admin hard-coded
    // false). runsApi has no such hard-coded-false flag, so it stays
    // fabrication-guarded below.
    expect(caps.roomGrants).toBe(true);
    expect(caps.kanbanCli).toBe(false);
    expect(caps.jobsApi).toBe(true);

    // Unknown-version gateway that omits everything: fabricate nothing.
    const unknownClient = new HermesGatewayClient({
      baseUrl: "http://127.0.0.1:9",
      apiServerKey: apiKey,
      fetchImpl: (async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({}),
          text: async () => "",
        }) as Response) as typeof fetch,
      cliProbe: async () => false,
    });
    const unknownCaps = await unknownClient.probeCapabilities();
    expect(unknownCaps.jobsApi).toBe(false);
    expect(unknownCaps.roomGrants).toBe(false);

    // Real Hermes nested shape: { features, endpoints }.
    const nestedFetch = (async (url: string) => {
      const isCaps = String(url).includes("/v1/capabilities");
      return {
        ok: true,
        status: 200,
        json: async () =>
          isCaps
            ? { features: { run_submission: true, jobs_admin: false }, endpoints: { runs: { method: "POST" } } }
            : { version: "0.23.1" },
        text: async () => "",
      } as Response;
    }) as typeof fetch;
    const nestedClient = new HermesGatewayClient({
      baseUrl: "http://127.0.0.1:9",
      apiServerKey: apiKey,
      fetchImpl: nestedFetch,
      cliProbe: async () => true,
    });
    const nestedCaps = await nestedClient.probeCapabilities();
    expect(nestedCaps.runsApi).toBe(true);
    // jobs_admin:false is the hard-coded 0.23.1 flag; the route table wins.
    expect(nestedCaps.jobsApi).toBe(true);
    expect(nestedCaps.kanbanCli).toBe(true);
  });
});

describe("OpenAPI parity (DOC-3)", () => {
  it("documents every registered integration route (method + path, bidirectional)", async () => {
    const { readFileSync } = await import("node:fs");
    const { buildOpenApiDocument } = await import("@hermes365/contracts");
    const { readdirSync } = await import("node:fs");
    const sources = ["services/integration/src/app.ts"];
    for (const f of readdirSync("services/integration/src/routes")) {
      if (f.endsWith(".ts") && f !== "context.ts") sources.push(`services/integration/src/routes/${f}`);
    }
    const normalize = (p: string) => p.replace(/\{\*([a-zA-Z]+)\}/g, "{$1}").replace(/:([a-zA-Z]+)/g, "{$1}");
    // Method-aware: "get /api/v1/health" style keys. Path-only parity would
    // let a GET<->POST drift on an existing path pass CI undetected.
    const found = new Set<string>();
    for (const file of sources) {
      const source = readFileSync(file, "utf8");
      for (const m of source.matchAll(/app\.(get|post|patch|put|delete)\(\s*["']([^"']+)["']/g)) {
        const [, method, routePath] = m;
        if (method && routePath) found.add(`${method} ${normalize(routePath)}`);
      }
    }
    // Routes registered via the kanbanAction() helper use a template suffix;
    // the helper registers POST (see kanban.ts). Derive from registrations.
    const kanbanSource = readFileSync("services/integration/src/routes/kanban.ts", "utf8");
    for (const m of kanbanSource.matchAll(/kanbanAction\(\s*["']([^"']+)["']/g)) {
      const suffix = m[1];
      if (suffix) found.add(`post ${normalize(`/api/v1/projects/:id/kanban/tasks/:taskId/${suffix}`)}`);
    }
    const doc = buildOpenApiDocument("http://127.0.0.1:3978") as {
      paths: Record<string, Record<string, unknown>>;
    };
    const documented = new Set<string>();
    for (const [path, ops] of Object.entries(doc.paths)) {
      for (const method of Object.keys(ops)) {
        if (["get", "post", "patch", "put", "delete"].includes(method)) documented.add(`${method} ${path}`);
      }
    }
    const missing = [...found].filter((op) => !documented.has(op));
    expect(missing).toEqual([]);
    // Bidirectional: every documented operation must correspond to a real route.
    const stale = [...documented].filter((op) => !found.has(op));
    expect(stale).toEqual([]);
    // The loopback diag surface (diagApp) is deliberately NOT part of the
    // /api/v1 OpenAPI contract (separate token, never internet-routed), but
    // it must not grow routes invisibly: pin its exact registration set.
    const diagSource = readFileSync("services/integration/src/routes/diag.ts", "utf8");
    const diagFound = new Set<string>();
    for (const m of diagSource.matchAll(/diagApp\.(get|post|patch|put|delete)\(\s*["']([^"']+)["']/g)) {
      const [, method, routePath] = m;
      if (method && routePath) diagFound.add(`${method} ${normalize(routePath)}`);
    }
    expect([...diagFound].sort()).toEqual([
      "get /local/approvals",
      "get /local/diagnostics",
      "post /local/approvals/{id}/decision",
      "post /local/hermes-events",
      "post /local/system/{action}",
    ]);
  });

  it("keeps method-level parity between routes and the OpenAPI registry (audit ARCH-2)", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const { buildOpenApiDocument } = await import("@hermes365/contracts");
    const sources = ["services/integration/src/app.ts"];
    for (const f of readdirSync("services/integration/src/routes")) {
      if (f.endsWith(".ts") && f !== "context.ts") sources.push(`services/integration/src/routes/${f}`);
    }
    const normalize = (p: string) => p.replace(/\{\*([a-zA-Z]+)\}/g, "{$1}").replace(/:([a-zA-Z]+)/g, "{$1}");
    const routeOps = new Set<string>();
    for (const file of sources) {
      const source = readFileSync(file, "utf8");
      for (const m of source.matchAll(/app\.(get|post|patch|put|delete)\(\s*["']([^"']+)["']/g)) {
        const p = m[2] ?? "";
        if (p.startsWith("/api/")) routeOps.add(`${m[1]} ${normalize(p)}`);
      }
    }
    const kanbanSource = readFileSync("services/integration/src/routes/kanban.ts", "utf8");
    for (const m of kanbanSource.matchAll(/kanbanAction\(\s*["']([^"']+)["']/g)) {
      const suffix = m[1];
      if (suffix) routeOps.add(`post ${normalize(`/api/v1/projects/:id/kanban/tasks/:taskId/${suffix}`)}`);
    }
    const doc = buildOpenApiDocument("http://127.0.0.1:3978") as {
      paths: Record<string, Record<string, unknown>>;
    };
    const documentedOps = new Set<string>();
    const verbs = new Set(["get", "post", "patch", "put", "delete"]);
    for (const [p, entry] of Object.entries(doc.paths)) {
      if (!p.startsWith("/api/")) continue;
      for (const verb of Object.keys(entry)) {
        if (verbs.has(verb)) documentedOps.add(`${verb} ${normalize(p)}`);
      }
    }
    // Loopback diag routes (/local/*) are intentionally outside the public
    // OpenAPI registry and this parity scope (separate app + token auth).
    expect([...routeOps].filter((op) => !documentedOps.has(op)).sort()).toEqual([]);
    expect([...documentedOps].filter((op) => !routeOps.has(op)).sort()).toEqual([]);
  });

  it("every /api/v1 route registration carries requireEntraAuth (audit SEC-12 guard)", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const sources = ["services/integration/src/app.ts"];
    for (const f of readdirSync("services/integration/src/routes")) {
      if (f.endsWith(".ts") && f !== "context.ts" && f !== "diag.ts") {
        sources.push(`services/integration/src/routes/${f}`);
      }
    }
    const offenders: string[] = [];
    for (const file of sources) {
      const source = readFileSync(file, "utf8");
      const matches = [...source.matchAll(/app\.(?:get|post|patch|put|delete)\(\s*[`'"]([^`'"]+)[`'"]/g)];
      matches.forEach((m, i) => {
        const p = m[1] ?? "";
        if (!p.startsWith("/api/v1")) return;
        const start = m.index ?? 0;
        const end = matches[i + 1]?.index ?? source.length;
        const segment = source.slice(start, end);
        if (!segment.includes("requireEntraAuth")) offenders.push(`${file}: ${p}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});

describe("RBAC matrix + confirmation gates (Round 2)", () => {
  it("viewer is GET-only: POST /runs 403, collaborator passes role gate (404 profile)", async () => {
    const h = await buildHarness({ verifyBot: true });
    const viewerRes = await fetch(`${h.base}/api/v1/runs`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.viewerToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ profileSlug: "chief-of-staff", prompt: "hi" }),
    });
    expect(viewerRes.status).toBe(403);
    const collabRes = await fetch(`${h.base}/api/v1/runs`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.collaboratorToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ profileSlug: "chief-of-staff", prompt: "hi" }),
    });
    // discoverProfiles is [] in the harness, so a passed role gate surfaces as 404, not 403.
    expect(collabRes.status).toBe(404);
  });

  it("owner-gates principals/audit reads and strips nonces for non-owners", async () => {
    const h = await buildHarness({ verifyBot: true });
    const fields = {
      runId: "run-rbac-1",
      profileSlug: "chief-of-staff",
      actionType: "git_push",
      resourceTarget: "origin/main",
      summary: "Push main",
    };
    h.store.createApprovalRequest({
      id: "appr-rbac-1",
      ...fields,
      riskLevel: "high",
      payloadHash: computeApprovalPayloadHash(fields),
      nonce: generateApprovalNonce(),
      requestedBy: "chief-of-staff",
      ttlSeconds: 3600,
    });
    expect(
      (await fetch(`${h.base}/api/v1/principals`, { headers: { Authorization: `Bearer ${h.viewerToken}` } })).status,
    ).toBe(403);
    expect(
      (await fetch(`${h.base}/api/v1/audit`, { headers: { Authorization: `Bearer ${h.viewerToken}` } })).status,
    ).toBe(403);
    const viewerList = (await (
      await fetch(`${h.base}/api/v1/approvals`, { headers: { Authorization: `Bearer ${h.viewerToken}` } })
    ).json()) as { approvals: Array<{ nonce: string }> };
    expect(viewerList.approvals[0]?.nonce).toBe("");
    const ownerList = (await (
      await fetch(`${h.base}/api/v1/approvals`, { headers: { Authorization: `Bearer ${h.ownerToken}` } })
    ).json()) as { approvals: Array<{ nonce: string }> };
    expect(ownerList.approvals[0]?.nonce.length).toBeGreaterThan(0);
    const viewerDecide = await fetch(`${h.base}/api/v1/approvals/appr-rbac-1/decide`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.viewerToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "approved", nonce: ownerList.approvals[0]?.nonce }),
    });
    expect(viewerDecide.status).toBe(403);
  });

  it("requires confirmation for skill install (428) and owner role (403)", async () => {
    const h = await buildHarness({ verifyBot: true });
    const unconfirmed = await fetch(`${h.base}/api/v1/skills/install`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.ownerToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: "openai/skills/skill-creator", confirmed: false }),
    });
    expect(unconfirmed.status).toBe(428);
    const collab = await fetch(`${h.base}/api/v1/skills/install`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.collaboratorToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: "openai/skills/skill-creator", confirmed: true }),
    });
    expect(collab.status).toBe(403);
  });

  it("requires confirmation for SharePoint publish (428 after graph binding)", async () => {
    const h = await buildHarness({ verifyBot: true });
    const now = new Date().toISOString();
    h.store.upsertProject({
      id: "proj-sp-1",
      slug: "sp-proj",
      name: "SP Proj",
      description: "",
      status: "active",
      priority: "medium",
      hermesProjectSlug: null,
      hermesKanbanBoard: null,
      teamsChannelId: null,
      teamsTeamId: null,
      localWorkspacePath: null,
      gitRepoPath: null,
      sharepointSiteId: "site-1",
      plannerPlanId: null,
      approvalPolicy: "standard",
      chiefAgentSlug: "chief-of-staff",
      createdAt: now,
      updatedAt: now,
    });
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const graphToken = `${b64({ alg: "none" })}.${b64({
      oid: ownerOid,
      aud: "https://graph.microsoft.com",
      scp: "Sites.Selected",
      exp: Math.floor(Date.now() / 1000) + 600,
    })}.sig`;
    const res = await fetch(`${h.base}/api/v1/projects/proj-sp-1/sharepoint/documents`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${h.ownerToken}`,
        "Content-Type": "application/json",
        "X-Graph-Access-Token": graphToken,
      },
      body: JSON.stringify({ path: "brief.md", content: "# hi", confirmed: false }),
    });
    expect(res.status).toBe(428);
  });

  it("rejects a Graph token whose signature/issuer verification fails (403, fail-closed)", async () => {
    const h = await buildHarness({
      verifyBot: true,
      graphTokenVerifier: async () => {
        throw new Error("signature verification failed");
      },
    });
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    // Perfect claims, forged signature: claim binding alone must not pass.
    const forged = `${b64({ alg: "RS256", kid: "x" })}.${b64({
      oid: ownerOid,
      aud: "https://graph.microsoft.com",
      scp: "Sites.Selected",
      exp: Math.floor(Date.now() / 1000) + 600,
    })}.forged`;
    const res = await fetch(`${h.base}/api/v1/m365/sharepoint/sites`, {
      headers: { Authorization: `Bearer ${h.ownerToken}`, "X-Graph-Access-Token": forged },
    });
    expect(res.status).toBe(403);
  });

  it("accepts the Graph GUID audience form in token binding (live Entra variant)", async () => {
    const h = await buildHarness({ verifyBot: true });
    const now = new Date().toISOString();
    h.store.upsertProject({
      id: "proj-sp-guid",
      slug: "sp-guid-proj",
      name: "SP GUID Proj",
      description: "",
      status: "active",
      priority: "medium",
      hermesProjectSlug: null,
      hermesKanbanBoard: null,
      teamsChannelId: null,
      teamsTeamId: null,
      localWorkspacePath: null,
      gitRepoPath: null,
      sharepointSiteId: "site-1",
      plannerPlanId: null,
      approvalPolicy: "standard",
      chiefAgentSlug: "chief-of-staff",
      createdAt: now,
      updatedAt: now,
    });
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    // Live-verified Entra variant: Graph v2 tokens can carry the well-known
    // Graph application GUID as aud instead of the URL form.
    const graphToken = `${b64({ alg: "none" })}.${b64({
      oid: ownerOid,
      aud: "00000003-0000-0000-c000-000000000000",
      scp: "Sites.Selected",
      exp: Math.floor(Date.now() / 1000) + 600,
    })}.sig`;
    const res = await fetch(`${h.base}/api/v1/projects/proj-sp-guid/sharepoint/documents`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${h.ownerToken}`,
        "Content-Type": "application/json",
        "X-Graph-Access-Token": graphToken,
      },
      body: JSON.stringify({ path: "brief.md", content: "# hi", confirmed: false }),
    });
    // 428 (confirmation guardrail) proves binding passed; a rejected
    // audience would have produced 403 before the guardrail.
    expect(res.status).toBe(428);
  });

  it("routes specific Kanban actions (assign/archive) instead of shadowing them with the generic transition route", async () => {
    const calls: string[][] = [];
    const cliBridge = new HermesCliBridge({
      runner: async (_bin, args) => {
        calls.push([...args]);
        return { stdout: "ok", stderr: "" };
      },
    });
    const h = await buildHarness({ verifyBot: true, cliBridge });
    const now = new Date().toISOString();
    h.store.upsertProject({
      id: "proj-kb-1",
      slug: "kb-proj",
      name: "KB Proj",
      description: "",
      status: "active",
      priority: "medium",
      hermesProjectSlug: null,
      hermesKanbanBoard: "default",
      teamsChannelId: null,
      teamsTeamId: null,
      localWorkspacePath: null,
      gitRepoPath: null,
      sharepointSiteId: null,
      plannerPlanId: null,
      approvalPolicy: "standard",
      chiefAgentSlug: "chief-of-staff",
      createdAt: now,
      updatedAt: now,
    });
    const auth = { Authorization: `Bearer ${h.ownerToken}`, "Content-Type": "application/json" };

    // Specific routes must win over POST …/tasks/:taskId/:action.
    const assign = await fetch(`${h.base}/api/v1/projects/proj-kb-1/kanban/tasks/t_1/assign`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ assignee: "chief-of-staff" }),
    });
    expect(assign.status).toBe(200);
    expect(calls.some((a) => a.includes("assign"))).toBe(true);

    const archive = await fetch(`${h.base}/api/v1/projects/proj-kb-1/kanban/tasks/t_1/archive`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({}),
    });
    expect(archive.status).toBe(200);
    expect(calls.some((a) => a.includes("archive"))).toBe(true);

    // The generic transitions still work after the specific routes.
    const complete = await fetch(`${h.base}/api/v1/projects/proj-kb-1/kanban/tasks/t_1/complete`, {
      method: "POST",
      headers: auth,
    });
    expect(complete.status).toBe(200);
    expect(calls.some((a) => a.includes("complete"))).toBe(true);

    // Unknown actions still 400 on the generic route.
    const bogus = await fetch(`${h.base}/api/v1/projects/proj-kb-1/kanban/tasks/t_1/bogus`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({}),
    });
    expect(bogus.status).toBe(400);
  });

  it("serves extended Kanban surface (assignees/dispatch/batch/reclaim/board create) and guards attachment paths", async () => {
    const calls: string[][] = [];
    const cliBridge = new HermesCliBridge({
      runner: async (_bin, args) => {
        calls.push([...args]);
        // Assignees JSON probe: answer with a parseable payload.
        if (args.includes("assignees"))
          return { stdout: JSON.stringify([{ name: "builder", on_disk: true, counts: { todo: 2 } }]), stderr: "" };
        return { stdout: "{}", stderr: "" };
      },
    });
    const h = await buildHarness({ verifyBot: true, cliBridge });
    const now = new Date().toISOString();
    h.store.upsertProject({
      id: "proj-kb-2",
      slug: "kb2-proj",
      name: "KB2 Proj",
      description: "",
      status: "active",
      priority: "medium",
      hermesProjectSlug: null,
      hermesKanbanBoard: "default",
      teamsChannelId: null,
      teamsTeamId: null,
      localWorkspacePath: null,
      gitRepoPath: null,
      sharepointSiteId: null,
      plannerPlanId: null,
      approvalPolicy: "standard",
      chiefAgentSlug: "chief-of-staff",
      createdAt: now,
      updatedAt: now,
    });
    const auth = { Authorization: `Bearer ${h.ownerToken}`, "Content-Type": "application/json" };
    const base = `${h.base}/api/v1/projects/proj-kb-2/kanban`;

    const assignees = await fetch(`${base}/assignees`, { headers: auth });
    expect(assignees.status).toBe(200);
    expect(await assignees.json()).toMatchObject({ assignees: [{ name: "builder", counts: { todo: 2 } }] });

    const dispatch = await fetch(`${base}/dispatch`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ dryRun: true }),
    });
    expect(dispatch.status).toBe(200);
    expect(calls.some((a) => a.includes("dispatch") && a.includes("--dry-run"))).toBe(true);

    const batch = await fetch(`${base}/tasks/batch`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ action: "archive", taskIds: ["t_1", "t_2"] }),
    });
    expect(batch.status).toBe(200);
    expect(await batch.json()).toMatchObject({ ok: true, count: 2 });
    expect(calls.some((a) => a.includes("archive") && a.includes("t_1") && a.includes("t_2"))).toBe(true);

    const reclaim = await fetch(`${base}/tasks/t_1/reclaim`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ reason: "stuck" }),
    });
    expect(reclaim.status).toBe(200);
    expect(calls.some((a) => a.includes("reclaim"))).toBe(true);

    const board = await fetch(`${base}/boards`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ slug: "fresh-board", name: "Fresh" }),
    });
    expect(board.status).toBe(201);
    expect(calls.some((a) => a.includes("boards") && a.includes("create") && a.includes("fresh-board"))).toBe(true);

    // Attachment path guard: system files outside allowed roots are refused
    // before the CLI is invoked.
    const attach = await fetch(`${base}/tasks/t_1/attachments`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ path: "/etc/passwd" }),
    });
    expect(attach.status).toBe(400);
    expect(calls.some((a) => a.includes("attach"))).toBe(false);

    // Secret basenames inside allowed roots are refused too (P2 regression):
    // the repo .env sits under the service cwd root, and per-profile
    // .env/auth.json sit under hermesHome — neither may be attached.
    for (const secretPath of [join(process.cwd(), ".env"), join(process.cwd(), "state.db")]) {
      const res = await fetch(`${base}/tasks/t_1/attachments`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ path: secretPath }),
      });
      expect(res.status).toBe(400);
    }
    expect(calls.some((a) => a.includes("attach"))).toBe(false);

    // Board import requires explicit confirmation (428 parity with restore).
    const importUnconfirmed = await fetch(`${base}/boards/import`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ path: "/tmp/anything.tar.gz" }),
    });
    expect(importUnconfirmed.status).toBe(428);

    // Export refuses to overwrite an existing archive at the destination.
    const exportTarget = join(process.cwd(), ".hermes365-export-test.tar.gz");
    writeFileSync(exportTarget, "x");
    try {
      const exportRes = await fetch(`${base}/boards/default/export`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ path: exportTarget }),
      });
      expect(exportRes.status).toBe(400);
      expect(calls.some((a) => a.includes("export"))).toBe(false);
    } finally {
      rmSync(exportTarget, { force: true });
    }
    // Generous timeout: this drives dozens of real-HTTP calls and times out
    // at 15s under coverage instrumentation on slower runners.
  }, 60_000);

  it("rejects a Graph token whose scp lacks the route's required scope", async () => {
    const h = await buildHarness({ verifyBot: true });
    const now = new Date().toISOString();
    h.store.upsertProject({
      id: "proj-sp-scope",
      slug: "sp-scope-proj",
      name: "SP Scope Proj",
      description: "",
      status: "active",
      priority: "medium",
      hermesProjectSlug: null,
      hermesKanbanBoard: null,
      teamsChannelId: null,
      teamsTeamId: null,
      localWorkspacePath: null,
      gitRepoPath: null,
      sharepointSiteId: "site-1",
      plannerPlanId: null,
      approvalPolicy: "standard",
      chiefAgentSlug: "chief-of-staff",
      createdAt: now,
      updatedAt: now,
    });
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    // Correct oid/aud/exp but minted for Mail only — replay at SharePoint
    // publish must fail binding (403) before the confirmation guardrail.
    const graphToken = `${b64({ alg: "none" })}.${b64({
      oid: ownerOid,
      aud: "00000003-0000-0000-c000-000000000000",
      scp: "Mail.ReadWrite",
      exp: Math.floor(Date.now() / 1000) + 600,
    })}.sig`;
    const res = await fetch(`${h.base}/api/v1/projects/proj-sp-scope/sharepoint/documents`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${h.ownerToken}`,
        "Content-Type": "application/json",
        "X-Graph-Access-Token": graphToken,
      },
      body: JSON.stringify({ path: "brief.md", content: "# hi", confirmed: false }),
    });
    expect(res.status).toBe(403);
  });

  it("rejects worktree creation through a symlinked .worktrees escape (400)", async (ctx) => {
    const { mkdirSync, symlinkSync, writeFileSync } = await import("node:fs");
    const h = await buildHarness({ verifyBot: true });
    const root = mkdtempSync(join(tmpdir(), "h365-wt-"));
    const repo = join(root, "repo");
    const outside = join(root, "outside");
    mkdirSync(repo, { recursive: true });
    mkdirSync(outside, { recursive: true });
    try {
      symlinkSync(outside, join(repo, ".worktrees"), "dir");
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EPERM" || code === "EACCES") ctx.skip("symlinks unavailable (unprivileged Windows)");
      throw err;
    }
    writeFileSync(join(repo, ".gitkeep"), "");
    const now = new Date().toISOString();
    h.store.upsertProject({
      id: "proj-wt-1",
      slug: "wt-proj",
      name: "WT Proj",
      description: "",
      status: "active",
      priority: "medium",
      hermesProjectSlug: null,
      hermesKanbanBoard: null,
      teamsChannelId: null,
      teamsTeamId: null,
      localWorkspacePath: null,
      gitRepoPath: repo,
      sharepointSiteId: null,
      plannerPlanId: null,
      approvalPolicy: "standard",
      chiefAgentSlug: "chief-of-staff",
      createdAt: now,
      updatedAt: now,
    });
    const res = await fetch(`${h.base}/api/v1/projects/proj-wt-1/worktrees`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.ownerToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ branch: "feat/x", createBranch: true }),
    });
    expect(res.status).toBe(400);
  });

  it("de-duplicates concurrent capability probes (cache + in-flight)", async () => {
    let healthCalls = 0;
    const fakeFetch = (async (url: string) => {
      const isHealth = String(url).includes("/health/detailed");
      if (isHealth) healthCalls += 1;
      await new Promise((r) => setTimeout(r, 20));
      return {
        ok: true,
        status: 200,
        json: async () => (isHealth ? { version: "0.23.1" } : { features: { run_submission: true }, endpoints: {} }),
        text: async () => "",
      } as Response;
    }) as typeof fetch;
    const client = new HermesGatewayClient({
      baseUrl: "http://127.0.0.1:9",
      apiServerKey: apiKey,
      fetchImpl: fakeFetch,
      cliProbe: async () => false,
    });
    const [a, b, c] = await Promise.all([
      client.probeCapabilities(),
      client.probeCapabilities(),
      client.probeCapabilities(),
    ]);
    expect(healthCalls).toBe(1);
    expect(a).toBe(b);
    expect(c.runsApi).toBe(true);
  });

  it("reports completed-run usage through onRunUsage exactly once per stream", async () => {
    const seen: Array<{ slug: string; total?: number }> = [];
    const sseBody = [
      `event: completed\ndata: ${JSON.stringify({ type: "completed", output_text: "OK", usage: { input_tokens: 100, output_tokens: 5 } })}\n\n`,
    ].join("");
    const fakeFetch = (async () =>
      ({
        ok: true,
        status: 200,
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(sseBody));
            controller.close();
          },
        }),
      }) as unknown as Response) as typeof fetch;
    const client = new HermesGatewayClient({
      baseUrl: "http://127.0.0.1:9",
      apiServerKey: apiKey,
      fetchImpl: fakeFetch,
      onRunUsage: (slug, usage) => seen.push({ slug, total: usage.totalTokens }),
    });
    const events = [];
    for await (const evt of client.streamRunEvents("chief-of-staff", "run-usage-1")) {
      events.push(evt);
    }
    expect(events[0]?.type).toBe("completed");
    expect(seen).toEqual([{ slug: "chief-of-staff", total: 105 }]);
  });
});

describe("Teams bot role gates (handler level)", () => {
  function buildBot(overrides?: {
    streamEvents?: Array<Record<string, unknown>>;
    getRun?: (runId: string) => Promise<Record<string, unknown>>;
    pollMaxAttempts?: number;
  }) {
    const store = new Hermes365Store(":memory:");
    const sent: Array<Record<string, unknown>> = [];
    let createRunCalls = 0;
    const hermesClient = {
      createRun: async () => {
        createRunCalls += 1;
        return {
          runId: "run-bot-1",
          profileSlug: "chief-of-staff",
          status: "running",
          sessionId: null,
          outputText: null,
          error: null,
          startedAt: new Date().toISOString(),
          completedAt: null,
        };
      },
      streamRunEvents: () => {
        const events = overrides?.streamEvents ?? [];
        let i = 0;
        return {
          [Symbol.asyncIterator]: () => ({
            next: async () =>
              i < events.length
                ? { done: false as const, value: events[i++] }
                : { done: true as const, value: undefined },
          }),
        };
      },
      getRun: async (slug: string, runId: string) =>
        overrides?.getRun
          ? overrides.getRun(runId)
          : {
              runId,
              profileSlug: slug,
              status: "completed",
              sessionId: null,
              outputText: "done",
              error: null,
              startedAt: new Date().toISOString(),
              completedAt: new Date().toISOString(),
            },
      probeCapabilities: async () => ({ gatewayReachable: true, hermesVersion: "0.23.1" }),
      submitClarification: async () => undefined,
      submitApproval: async () => undefined,
    } as unknown as HermesGatewayClient;
    const handler = new TeamsBotHandler({
      store,
      allowlist: new AllowlistPolicy({
        allowedTenantId: tenantId,
        allowedUserOids: [ownerOid, viewerOid, collaboratorOid],
      }),
      hermesClient,
      getProfiles: () => [
        {
          slug: "chief-of-staff",
          displayName: "Chief of Staff",
          description: "",
          sectionId: null,
          sectionName: null,
          model: null,
          provider: null,
          skills: [],
          status: "idle",
          isChiefOfStaff: true,
          activeRunCount: 0,
        },
      ],
      defaultChiefOfStaffSlug: "chief-of-staff",
      proactiveSender: {
        async send(msg) {
          sent.push(msg as unknown as Record<string, unknown>);
          return { activityId: "act-1" };
        },
      },
      publicBaseUrl: "https://mac.tailnet.ts.net",
      approvalTtlSeconds: 3600,
      resolveRole: (oid) => (oid === viewerOid ? "viewer" : oid === collaboratorOid ? "collaborator" : "owner"),
      pollIntervalMs: 1,
      pollMaxAttempts: overrides?.pollMaxAttempts ?? 3,
    });
    return { store, handler, sent, createRunCalls: () => createRunCalls };
  }

  const baseActivity = {
    id: "act-1",
    channelId: "msteams",
    serviceUrl: "https://smba.trafficmanager.net/teams",
    conversation: { id: "conv-1" },
    channelData: { tenant: { id: tenantId }, channel: { id: "19:chan@thread" } },
  };

  it("viewer free-text dispatch is denied before any run is created", async () => {
    const { handler, createRunCalls } = buildBot();
    const res = await handler.handleActivity({
      ...baseActivity,
      type: "message",
      text: "run something expensive",
      from: { id: "u1", aadObjectId: viewerOid },
    });
    expect(res.body.status).toBe("forbidden_role");
    expect(createRunCalls()).toBe(0);
  });

  it("viewer message-extension decision is denied before recording", async () => {
    const { store, handler } = buildBot();
    const now = new Date().toISOString();
    store.upsertProject({
      id: "proj-me-1",
      slug: "me-proj",
      name: "ME Proj",
      description: "",
      status: "active",
      priority: "medium",
      hermesProjectSlug: null,
      hermesKanbanBoard: null,
      teamsChannelId: "19:chan@thread",
      teamsTeamId: null,
      localWorkspacePath: null,
      gitRepoPath: null,
      sharepointSiteId: null,
      plannerPlanId: null,
      approvalPolicy: "standard",
      chiefAgentSlug: "chief-of-staff",
      createdAt: now,
      updatedAt: now,
    });
    const res = await handler.handleActivity({
      ...baseActivity,
      id: "act-2",
      type: "invoke",
      name: "composeExtension/submitAction",
      from: { id: "u1", aadObjectId: viewerOid },
      value: {
        commandId: "captureDecisionFromMessage",
        messagePayload: { id: "m1", body: { content: "Ship it" } },
        data: { title: "Ship it", details: "Because reasons" },
      },
    });
    expect(store.listDecisions("proj-me-1")).toEqual([]);
    expect(JSON.stringify(res.body)).toContain("Collaborator role required");
  });
});

function buildSuspendedBot(opts: {
  streamEvents: Array<Record<string, unknown>>;
  getRunCompleted: boolean;
  pollMaxAttempts?: number;
}) {
  const store = new Hermes365Store(":memory:");
  const sent: Array<Record<string, unknown>> = [];
  const events = opts.streamEvents;
  const hermesClient = {
    createRun: async () => ({
      runId: "run-bot-1",
      profileSlug: "chief-of-staff",
      status: "running",
      sessionId: null,
      outputText: null,
      error: null,
      startedAt: new Date().toISOString(),
      completedAt: null,
    }),
    streamRunEvents: () => {
      let i = 0;
      return {
        [Symbol.asyncIterator]: () => ({
          next: async () =>
            i < events.length
              ? { done: false as const, value: events[i++] }
              : { done: true as const, value: undefined },
        }),
      };
    },
    getRun: async (slug: string, runId: string) => ({
      runId,
      profileSlug: slug,
      status: opts.getRunCompleted ? "completed" : "running",
      sessionId: null,
      outputText: opts.getRunCompleted ? "Poll-delivered output" : null,
      error: null,
      startedAt: new Date().toISOString(),
      completedAt: opts.getRunCompleted ? new Date().toISOString() : null,
    }),
    submitClarification: async () => undefined,
    submitApproval: async () => undefined,
    probeCapabilities: async () => ({ gatewayReachable: true, hermesVersion: "0.23.1" }),
  } as unknown as HermesGatewayClient;
  const handler = new TeamsBotHandler({
    store,
    allowlist: new AllowlistPolicy({
      allowedTenantId: tenantId,
      allowedUserOids: [ownerOid, viewerOid, collaboratorOid],
    }),
    hermesClient,
    getProfiles: () => [
      {
        slug: "chief-of-staff",
        displayName: "Chief of Staff",
        description: "",
        sectionId: null,
        sectionName: null,
        model: null,
        provider: null,
        skills: [],
        status: "idle",
        isChiefOfStaff: true,
        activeRunCount: 0,
      },
    ],
    defaultChiefOfStaffSlug: "chief-of-staff",
    proactiveSender: {
      async send(msg) {
        sent.push(msg as unknown as Record<string, unknown>);
        return { activityId: "act-1" };
      },
    },
    publicBaseUrl: "https://mac.tailnet.ts.net",
    approvalTtlSeconds: 3600,
    resolveRole: (oid) => (oid === viewerOid ? "viewer" : oid === collaboratorOid ? "collaborator" : "owner"),
    pollIntervalMs: 1,
    pollMaxAttempts: opts.pollMaxAttempts ?? 3,
  });
  return { store, handler, sent };
}

describe("Teams bot suspended-stream delivery", () => {
  const approvalEvent = {
    type: "approval_required",
    runId: "run-bot-1",
    approvalId: "hermes-appr-1",
    actionType: "git_push",
    summary: "Push to origin main",
    resourceTarget: "origin/main",
    riskLevel: "high",
    timestamp: new Date().toISOString(),
  };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(cond: () => boolean, ms = 3000): Promise<boolean> {
    const start = Date.now();
    while (Date.now() - start < ms) {
      if (cond()) return true;
      await sleep(10);
    }
    return cond();
  }

  it("stream closes after approval_required: poll delivers terminal card and untracks", async () => {
    const bot = buildSuspendedBot({ streamEvents: [approvalEvent], getRunCompleted: true });
    const res = await bot.handler.handleActivity({
      id: "act-s1",
      type: "message",
      channelId: "msteams",
      serviceUrl: "https://smba.trafficmanager.net/teams",
      text: "push the change",
      from: { id: "u1", aadObjectId: collaboratorOid },
      conversation: { id: "conv-9" },
      channelData: { tenant: { id: tenantId } },
    });
    expect(res.body.status).toBe("accepted");
    const delivered = await waitFor(() => bot.sent.length >= 2 && bot.store.listActiveRuns().length === 0);
    expect(delivered).toBe(true);
    expect(bot.store.listPendingApprovals().length).toBeGreaterThan(0);
  });

  it("unresolved after poll bound: tracking row is kept for the reconciler", async () => {
    const bot = buildSuspendedBot({ streamEvents: [approvalEvent], getRunCompleted: false, pollMaxAttempts: 2 });
    await bot.handler.handleActivity({
      id: "act-s2",
      type: "message",
      channelId: "msteams",
      serviceUrl: "https://smba.trafficmanager.net/teams",
      text: "push the change",
      from: { id: "u1", aadObjectId: collaboratorOid },
      conversation: { id: "conv-9" },
      channelData: { tenant: { id: tenantId } },
    });
    const kept = await waitFor(() => bot.store.listActiveRuns().some((r) => r.runId === "run-bot-1"));
    expect(kept).toBe(true);
    // Give the poll a chance to (incorrectly) untrack if it were going to.
    await sleep(100);
    expect(bot.store.listActiveRuns().some((r) => r.runId === "run-bot-1")).toBe(true);
    expect(bot.sent.length).toBe(1); // approval card only
  });
});

describe("Graph/attachment guards (no live calls)", () => {
  function fakeResponse(init: { status: number; etag?: string; json?: unknown; location?: string }): Response {
    return {
      ok: init.status >= 200 && init.status < 300,
      status: init.status,
      headers: {
        get: (name: string) => {
          const lower = name.toLowerCase();
          if (lower === "etag" || lower === "@odata.etag") return init.etag ?? null;
          if (lower === "location") return init.location ?? null;
          return null;
        },
      },
      json: async () => init.json ?? {},
      text: async () => JSON.stringify(init.json ?? {}),
      body: null,
    } as unknown as Response;
  }

  it("refuses Planner update without ETag (502) and maps 412 to 409", async () => {
    const { MicrosoftGraphClient, GraphApiError } = await import("@hermes365/microsoft-graph");
    const noEtag = new MicrosoftGraphClient({
      accessToken: "tok",
      fetchImpl: (async () => fakeResponse({ status: 200, json: { id: "t1" } })) as typeof fetch,
    });
    await expect(noEtag.updatePlannerTask("t1", { kanbanTaskId: "k1", title: "X" })).rejects.toMatchObject({
      statusCode: 502,
    });

    let patchCount = 0;
    const conflict = new MicrosoftGraphClient({
      accessToken: "tok",
      fetchImpl: (async (_url: string, init?: RequestInit) => {
        if (init?.method === "PATCH") {
          patchCount += 1;
          return fakeResponse({ status: 412, json: { error: "etag mismatch" } });
        }
        return fakeResponse({ status: 200, etag: 'W/"abc"', json: { id: "t1" } });
      }) as typeof fetch,
    });
    await expect(conflict.updatePlannerTask("t1", { kanbanTaskId: "k1", title: "X" })).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(patchCount).toBe(1);
    expect(GraphApiError).toBeDefined();
  });

  it("attachment fetch refuses redirects to non-Microsoft hosts (no second fetch)", async () => {
    const { BotFrameworkProactiveSender } = await import("@hermes365/teams-adapter");
    const calls: string[] = [];
    const sender = new BotFrameworkProactiveSender({
      botAppId: "22222222-2222-2222-2222-222222222222",
      botAppPassword: "secret",
      botTenantId: tenantId,
      fetchImpl: (async (url: string | URL) => {
        const u = String(url);
        calls.push(u);
        if (u.includes("login.microsoftonline.com")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ access_token: "tok", expires_in: 3600 }),
            headers: { get: () => null },
          } as unknown as Response;
        }
        return fakeResponse({ status: 302, location: "https://evil.example/steal" });
      }) as typeof fetch,
    });
    const result = await sender.fetchAttachmentContent({
      serviceUrl: "https://smba.trafficmanager.net/teams",
      contentUrl: "https://smba.trafficmanager.net/teams/v3/conversations/c/attachments/a",
    });
    expect(result).toBeNull();
    expect(calls.some((c) => c.includes("evil.example"))).toBe(false);
  });
});

describe("System restore staging", () => {
  it("requires confirmation and stages a verified backup without touching the live DB", async () => {
    const { existsSync } = await import("node:fs");
    const dir = mkdtempSync(join(tmpdir(), "h365-restore-"));
    const dbPath = join(dir, "hermes365.db");
    const h = await buildHarness({ verifyBot: true, dbPath });
    const backupFile = "hermes365-2026-12-15T00-00-00-000Z.db";
    await h.store.backupTo(join(dir, "backups", backupFile));
    const before = existsSync(`${dbPath}.restore-pending`);
    expect(before).toBe(false);

    const unconfirmed = await fetch(`${h.base}/api/v1/system/restore`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.ownerToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ backupFile, confirmed: false }),
    });
    expect(unconfirmed.status).toBe(428);
    expect(existsSync(`${dbPath}.restore-pending`)).toBe(false);

    const staged = await fetch(`${h.base}/api/v1/system/restore`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.ownerToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ backupFile, confirmed: true }),
    });
    expect(staged.status).toBe(200);
    const body = (await staged.json()) as { restartRequired?: boolean };
    expect(body.restartRequired).toBe(true);
    expect(existsSync(`${dbPath}.restore-pending`)).toBe(true);
    // Traversal attempts are rejected by basename validation.
    const traversal = await fetch(`${h.base}/api/v1/system/restore`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.ownerToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ backupFile: "../hermes365.db", confirmed: true }),
    });
    expect(traversal.status).toBe(400);
  });
});

describe("Worktree intermediate symlink containment", () => {
  it("rejects destPath through a symlinked subdirectory of .worktrees", async (ctx) => {
    const { mkdirSync, symlinkSync } = await import("node:fs");
    const h = await buildHarness({ verifyBot: true });
    const root = mkdtempSync(join(tmpdir(), "h365-wt2-"));
    const repo = join(root, "repo");
    const trees = join(repo, ".worktrees");
    const outside = join(root, "outside");
    mkdirSync(trees, { recursive: true });
    mkdirSync(outside, { recursive: true });
    try {
      symlinkSync(outside, join(trees, "link"), "dir");
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EPERM" || code === "EACCES") ctx.skip("symlinks unavailable (unprivileged Windows)");
      throw err;
    }
    const now = new Date().toISOString();
    h.store.upsertProject({
      id: "proj-wt-2",
      slug: "wt-proj-2",
      name: "WT2",
      description: "",
      status: "active",
      priority: "medium",
      hermesProjectSlug: null,
      hermesKanbanBoard: null,
      teamsChannelId: null,
      teamsTeamId: null,
      localWorkspacePath: null,
      gitRepoPath: repo,
      sharepointSiteId: null,
      plannerPlanId: null,
      approvalPolicy: "standard",
      chiefAgentSlug: "chief-of-staff",
      createdAt: now,
      updatedAt: now,
    });
    const res = await fetch(`${h.base}/api/v1/projects/proj-wt-2/worktrees`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.ownerToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ branch: "feat/y", destPath: join(trees, "link", "evil"), createBranch: true }),
    });
    expect(res.status).toBe(400);
  });
});

describe("Worktree first-create on a repo without .worktrees yet", () => {
  it("does not reject with 400 containment before git runs", async () => {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    const h = await buildHarness({ verifyBot: true });
    const root = mkdtempSync(join(tmpdir(), "h365-wt3-"));
    const repo = join(root, "repo");
    mkdirSync(repo, { recursive: true });
    writeFileSync(join(repo, ".gitkeep"), "");
    const now = new Date().toISOString();
    h.store.upsertProject({
      id: "proj-wt-3",
      slug: "wt-proj-3",
      name: "WT3",
      description: "",
      status: "active",
      priority: "medium",
      hermesProjectSlug: null,
      hermesKanbanBoard: null,
      teamsChannelId: null,
      teamsTeamId: null,
      localWorkspacePath: null,
      gitRepoPath: repo,
      sharepointSiteId: null,
      plannerPlanId: null,
      approvalPolicy: "standard",
      chiefAgentSlug: "chief-of-staff",
      createdAt: now,
      updatedAt: now,
    });
    const res = await fetch(`${h.base}/api/v1/projects/proj-wt-3/worktrees`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.ownerToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        branch: "feat/first",
        destPath: join(repo, ".worktrees", "feat-first"),
        createBranch: true,
      }),
    });
    // Containment passes; the (non-git) repo then fails in git itself; any
    // non-400 outcome proves the containment gate let the create through.
    expect(res.status).not.toBe(400);
  });
});

describe("DB integrity surfacing (bad path)", () => {
  it("degrades health and fails readyz when integrityCheck reports issues", async () => {
    const { vi } = await import("vitest");
    const spy = vi.spyOn(Hermes365Store.prototype, "integrityCheck").mockReturnValue(["corrupt page 4"]);
    try {
      const h = await buildHarness({ verifyBot: true });
      const health = (await (
        await fetch(`${h.base}/api/v1/health`, { headers: { Authorization: `Bearer ${h.ownerToken}` } })
      ).json()) as { status: string; dbIntegrity?: { ok: boolean; issueCount: number } };
      expect(health.dbIntegrity).toMatchObject({ ok: false, issueCount: 1 });
      expect(health.status).toBe("degraded");
      const readyRes = await fetch(`${h.base}/readyz`);
      expect(readyRes.status).toBe(503);
      const ready = (await readyRes.json()) as { dbIntegrityOk?: boolean };
      expect(ready.dbIntegrityOk).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("readiness probe limiter exemption", () => {
  it("/readyz stays available past the pre-auth IP limit (probe contract is 200/503 only)", async () => {
    const h = await buildHarness({ verifyBot: true });
    // 130 rapid probes exceed the 120/min pre-auth window; both probe
    // endpoints must stay exempt (no 429s).
    for (let i = 0; i < 130; i++) {
      const res = await fetch(`${h.base}/readyz`);
      expect(res.status).toBe(200);
    }
    for (let i = 0; i < 130; i++) {
      const res = await fetch(`${h.base}/healthz`);
      expect(res.status).toBe(200);
    }
    // The limiter itself still guards API paths: unauthenticated calls
    // remain fail-closed (401 from Entra auth), never silently allowed.
    const apiRes = await fetch(`${h.base}/api/v1/agents`);
    expect(apiRes.status).toBe(401);
  });

  it("public SPA shell stays loadable past the pre-auth IP limit", async () => {
    const h = await buildHarness({ verifyBot: true });
    // One SPA load costs ~15 static requests; a burst past the 120/min
    // window must never 429 the shell itself (it loads pre-sign-in).
    // Status is 200 when a web dist is wired, else the plain 404. The
    // contract here is only "not rate-limited".
    for (let i = 0; i < 130; i++) {
      const res = await fetch(`${h.base}/app/`);
      expect(res.status).not.toBe(429);
    }
    for (let i = 0; i < 130; i++) {
      const res = await fetch(`${h.base}/app/assets/chunk.js`);
      expect(res.status).not.toBe(429);
    }
  });
});

describe("unbound kanban board (no silent default fallback)", () => {
  const seedUnbound = (h: Awaited<ReturnType<typeof buildHarness>>) => {
    const now = new Date().toISOString();
    h.store.upsertProject({
      id: "proj-unbound",
      slug: "unbound-proj",
      name: "Unbound Proj",
      description: "",
      status: "active",
      priority: "medium",
      hermesProjectSlug: "unbound-proj",
      hermesKanbanBoard: null,
      teamsChannelId: null,
      teamsTeamId: null,
      localWorkspacePath: null,
      gitRepoPath: null,
      sharepointSiteId: null,
      plannerPlanId: null,
      approvalPolicy: "standard",
      chiefAgentSlug: "chief-of-staff",
      createdAt: now,
      updatedAt: now,
    });
  };

  it("GET kanban + stats return empty results for an unbound project", async () => {
    const h = await buildHarness({ verifyBot: true });
    seedUnbound(h);
    const headers = { Authorization: `Bearer ${h.ownerToken}` };

    const kanbanRes = await fetch(`${h.base}/api/v1/projects/proj-unbound/kanban`, { headers });
    expect(kanbanRes.status).toBe(200);
    await expect(kanbanRes.json()).resolves.toEqual({ boardSlug: null, tasks: [] });

    const statsRes = await fetch(`${h.base}/api/v1/projects/proj-unbound/kanban/stats`, { headers });
    expect(statsRes.status).toBe(200);
    await expect(statsRes.json()).resolves.toEqual({ boardSlug: null, stats: null });
  });

  it("mutations answer 409 with a bind hint instead of touching the default board", async () => {
    const h = await buildHarness({ verifyBot: true });
    seedUnbound(h);
    const headers = { Authorization: `Bearer ${h.ownerToken}`, "Content-Type": "application/json" };

    const createRes = await fetch(`${h.base}/api/v1/projects/proj-unbound/kanban/tasks`, {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "Should not land on default" }),
    });
    expect(createRes.status).toBe(409);
    const createBody = (await createRes.json()) as { error: string };
    expect(createBody.error).toContain("bind-board");

    const transitionRes = await fetch(`${h.base}/api/v1/projects/proj-unbound/kanban/tasks/t1/complete`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    expect(transitionRes.status).toBe(409);
  });
});

describe("system metrics endpoint", () => {
  it("owner can read metrics snapshot; viewer is denied", async () => {
    const h = await buildHarness({ verifyBot: true });
    const res = await fetch(`${h.base}/api/v1/system/metrics`, {
      headers: { Authorization: `Bearer ${h.ownerToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      uptimeMs: number;
      dbIntegrity?: { ok: boolean };
      pendingApprovals: number;
      tokenUsage?: { provenance: string };
      kanbanWatchesAlive: number | null;
      kanbanWatcherFailingBoards: string[];
    };
    expect(typeof body.uptimeMs).toBe("number");
    expect(body.dbIntegrity?.ok).toBe(true);
    expect(typeof body.pendingApprovals).toBe("number");
    // Unwired watcher hook: null/[] rather than fabricated zeroes.
    expect(body.kanbanWatchesAlive).toBeNull();
    expect(body.kanbanWatcherFailingBoards).toEqual([]);
    const viewer = await fetch(`${h.base}/api/v1/system/metrics`, {
      headers: { Authorization: `Bearer ${h.viewerToken}` },
    });
    expect(viewer.status).toBe(403);
  });

  it("surfaces threshold alerts (backup absent, dead-lettered approvals)", async () => {
    const h = await buildHarness({ verifyBot: true });
    const getMetrics = async () => {
      const res = await fetch(`${h.base}/api/v1/system/metrics`, {
        headers: { Authorization: `Bearer ${h.ownerToken}` },
      });
      expect(res.status).toBe(200);
      return (await res.json()) as { alerts: string[]; deadLetteredApprovals: number };
    };
    const before = await getMetrics();
    expect(before.alerts).toContain("no_scheduled_backup");
    expect(before.alerts).not.toContain("db_integrity_failed");
    expect(before.deadLetteredApprovals).toBe(0);

    const nonce = generateApprovalNonce();
    const approval = h.store.createApprovalRequest({
      runId: "r-alert-1",
      profileSlug: "chief-of-staff",
      actionType: "git_push",
      summary: "Push",
      resourceTarget: "origin/main",
      riskLevel: "high",
      payloadHash: computeApprovalPayloadHash({
        runId: "r-alert-1",
        profileSlug: "chief-of-staff",
        actionType: "git_push",
        resourceTarget: "origin/main",
        summary: "Push",
      }),
      nonce,
      requestedBy: "chief-of-staff",
      ttlSeconds: 3600,
    });
    const decided = h.store.decideApprovalAtomic({
      id: approval.id,
      nonce,
      decision: "approved",
      decidedByOid: ownerOid,
      expectedPayloadHash: approval.payloadHash,
    });
    expect(decided).not.toBeNull();
    for (let i = 0; i < 10; i++) h.store.recordApprovalForwardAttempt(approval.id);

    const after = await getMetrics();
    expect(after.deadLetteredApprovals).toBe(1);
    expect(after.alerts).toContain("dead_lettered_approvals");
  });

  it("surfaces kanban watcher health + alert when the hook reports failing boards", async () => {
    const h = await buildHarness({
      verifyBot: true,
      kanbanWatcherState: () => ({ aliveWatches: 2, failingBoards: ["default"], watchCappedBoards: [] }),
    });
    const res = await fetch(`${h.base}/api/v1/system/metrics`, {
      headers: { Authorization: `Bearer ${h.ownerToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      alerts: string[];
      kanbanWatchesAlive: number | null;
      kanbanWatcherFailingBoards: string[];
    };
    expect(body.alerts).toContain("kanban_watcher_failing");
    expect(body.kanbanWatchesAlive).toBe(2);
    expect(body.kanbanWatcherFailingBoards).toEqual(["default"]);
  });
});

describe("withTtlCache (profile discovery cache)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reuses the produced value within the TTL and refreshes after it", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    let calls = 0;
    const cached = withTtlCache(() => ++calls, 10_000);
    expect(cached()).toBe(1);
    vi.setSystemTime(1_009_999);
    expect(cached()).toBe(1);
    expect(calls).toBe(1);
    vi.setSystemTime(1_010_001);
    expect(cached()).toBe(2);
    expect(calls).toBe(2);
  });

  it("never caches producer failures", () => {
    let calls = 0;
    const cached = withTtlCache(() => {
      calls++;
      if (calls === 1) throw new Error("discovery failed");
      return calls;
    }, 10_000);
    expect(() => cached()).toThrow("discovery failed");
    expect(cached()).toBe(2);
    expect(cached()).toBe(2);
    expect(calls).toBe(2);
  });
});

describe("createShutdownHandler (graceful drain)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function fakeServer(name: string, order: string[], hang = false) {
    return {
      close(cb?: (error?: Error) => void) {
        order.push(`${name}.close`);
        if (!hang) cb?.();
      },
    };
  }

  it("stops the watcher, closes servers, closes the store, then exits 0 once only", async () => {
    const order: string[] = [];
    const shutdown = createShutdownHandler({
      servers: [fakeServer("api", order), fakeServer("diag", order)],
      stopWatcher: () => order.push("watcher.stop"),
      closeStore: () => order.push("store.close"),
      exit: (code) => order.push(`exit:${code}`),
      log: (level, event) => order.push(`log:${level}:${event}`),
    });
    await shutdown("SIGTERM");
    expect(order).toEqual([
      "log:info:server.shutting_down",
      "watcher.stop",
      "api.close",
      "diag.close",
      "store.close",
      "exit:0",
    ]);
    // Second signal is a no-op (idempotent).
    await shutdown("SIGINT");
    expect(order).toHaveLength(6);
  });

  it("drains a hanging SSE server via closeAllConnections after the grace window (exit 0)", async () => {
    vi.useFakeTimers();
    const exits: number[] = [];
    let closeCb: ((err?: Error) => void) | undefined;
    const hangingServer = {
      close(cb?: (error?: Error) => void) {
        closeCb = cb;
      },
      closeIdleConnections: () => undefined,
      closeAllConnections: () => {
        // Force-close unblocks server.close()'s callback (SSE ended).
        closeCb?.();
      },
    };
    const shutdown = createShutdownHandler({
      servers: [hangingServer],
      stopWatcher: () => undefined,
      closeStore: () => undefined,
      exit: (code) => exits.push(code),
      log: () => undefined,
      forceExitMs: 5_000,
      drainGraceMs: 2_000,
    });
    const draining = shutdown("SIGTERM");
    await vi.advanceTimersByTimeAsync(2_000);
    await draining;
    expect(exits).toEqual([0]);
  });

  it("still drains and exits 0 when stopWatcher throws", async () => {
    const order: string[] = [];
    const shutdown = createShutdownHandler({
      servers: [fakeServer("api", order)],
      stopWatcher: () => {
        throw new Error("watcher wedged");
      },
      closeStore: () => order.push("store.close"),
      exit: (code) => order.push(`exit:${code}`),
      log: (level, event) => order.push(`log:${level}:${event}`),
    });
    await shutdown("SIGTERM");
    expect(order).toContain("log:error:server.stop_watcher_failed");
    expect(order).toContain("api.close");
    expect(order).toContain("store.close");
    expect(order).toContain("exit:0");
  });

  it("upgrades the pending exit code when a crash arrives mid-drain", async () => {
    vi.useFakeTimers();
    const exits: number[] = [];
    let closeCb: ((err?: Error) => void) | undefined;
    const hangingServer = {
      close(cb?: (error?: Error) => void) {
        closeCb = cb;
      },
      closeAllConnections: () => closeCb?.(),
    };
    const shutdown = createShutdownHandler({
      servers: [hangingServer],
      stopWatcher: () => undefined,
      closeStore: () => undefined,
      exit: (code) => exits.push(code),
      log: () => undefined,
      forceExitMs: 5_000,
      drainGraceMs: 2_000,
    });
    const draining = shutdown("SIGTERM");
    await shutdown("uncaughtException", 1);
    await vi.advanceTimersByTimeAsync(2_000);
    await draining;
    expect(exits).toEqual([1]);
  });

  it("force-exits 1 when a server close hangs past the backstop", async () => {
    vi.useFakeTimers();
    const exits: number[] = [];
    const shutdown = createShutdownHandler({
      servers: [fakeServer("api", [], true)],
      stopWatcher: () => undefined,
      closeStore: () => undefined,
      exit: (code) => exits.push(code),
      log: () => undefined,
      forceExitMs: 5_000,
    });
    const draining = shutdown("SIGTERM");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(exits).toEqual([1]);
    // Let the dangling promise settle without a second exit.
    vi.useRealTimers();
    expect(exits).toEqual([1]);
    void draining;
  });
});

describe("Teams approval wiring (shared forwarding factory)", () => {
  it("production bot handler forwards via ctx.forwardApprovalDecision, not the inline fallback", async () => {
    const h = await buildHarness({ verifyBot: true, failApprovalForward: true });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const nonce = generateApprovalNonce();
      const approval = h.store.createApprovalRequest({
        runId: "r-wire-1",
        profileSlug: "chief-of-staff",
        actionType: "git_push",
        summary: "Push release tag",
        resourceTarget: "origin/main",
        riskLevel: "high",
        payloadHash: computeApprovalPayloadHash({
          runId: "r-wire-1",
          profileSlug: "chief-of-staff",
          actionType: "git_push",
          resourceTarget: "origin/main",
          summary: "Push release tag",
        }),
        nonce,
        requestedBy: "chief-of-staff",
        ttlSeconds: 3600,
      });
      const res = await h.botHandler.handleActivity({
        type: "invoke",
        id: "wire-click-1",
        serviceUrl: "https://smba.trafficmanager.net/emea/",
        conversation: { id: "conv-wire", tenantId },
        from: { aadObjectId: ownerOid },
        value: { action: "h365_approval", approvalId: approval.id, nonce, decision: "approved" },
      });
      expect(res.status).toBe(200);
      expect(res.body.forwardingPending).toBe(true);
      expect(h.store.getApprovalRequest(approval.id)?.forwardAttempts).toBe(1);
      // Factory failures log via logEvent("error") -> console.error; the
      // inline fallback would console.warn instead. If app.ts ever drops the
      // callback wiring, this flips and fails.
      const warns = warnSpy.mock.calls.map((c) => String(c[0])).join("\n");
      const errs = errorSpy.mock.calls.map((c) => String(c[0])).join("\n");
      expect(warns).not.toContain("approval.forward_failed");
      expect(errs).toContain("approval.forward_failed");
    } finally {
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});

describe("reconcileSuspendedDeliveries (bounded-concurrent pass)", () => {
  it("keeps pending/failed intents excluded, drops terminal ones, warns on failed", async () => {
    const outcomes: Record<string, string> = {
      "run-delivered": "delivered",
      "run-missing": "not_found",
      "run-expired": "expired",
      "run-pending": "pending",
      "run-failed": "failed",
    };
    const logs: Array<{ level: string; event: string; runId?: unknown }> = [];
    const excluded = await reconcileSuspendedDeliveries({
      listSuspendedIntents: () => Object.keys(outcomes).map((runId) => ({ runId })),
      deliverSuspendedOutcome: async (runId) =>
        outcomes[runId] as "delivered" | "not_found" | "expired" | "pending" | "failed",
      log: (level, event, fields) => logs.push({ level, event, runId: fields?.runId }),
    });
    expect([...excluded].sort()).toEqual(["run-failed", "run-pending"]);
    expect(logs).toEqual([{ level: "warn", event: "runs.suspended_delivery_failed", runId: "run-failed" }]);
  });

  it("bounds simultaneous deliveries and handles an empty intent list", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const excluded = await reconcileSuspendedDeliveries({
      listSuspendedIntents: () => ["a", "b", "c", "d", "e", "f"].map((runId) => ({ runId })),
      deliverSuspendedOutcome: async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        return "pending";
      },
      log: () => undefined,
      maxConcurrentDeliveries: 2,
    });
    expect(maxInFlight).toBeLessThanOrEqual(2);
    expect(excluded.size).toBe(6);

    const none = await reconcileSuspendedDeliveries({
      listSuspendedIntents: () => [],
      deliverSuspendedOutcome: async () => "delivered",
      log: () => undefined,
    });
    expect(none.size).toBe(0);
  });

  it("settles all deliveries before rethrowing a deliver failure", async () => {
    const attempted: string[] = [];
    await expect(
      reconcileSuspendedDeliveries({
        listSuspendedIntents: () => [{ runId: "a" }, { runId: "b" }, { runId: "c" }],
        deliverSuspendedOutcome: async (runId) => {
          attempted.push(runId);
          if (runId === "b") throw new Error("store exploded");
          return "pending";
        },
        log: () => undefined,
        maxConcurrentDeliveries: 2,
      }),
    ).rejects.toThrow("store exploded");
    expect(attempted.sort()).toEqual(["a", "b", "c"]);
  });
});

describe("approval forwarding retry timer", () => {
  it("re-forwards due pending decisions on the 30s tick (not before backoff elapses)", async () => {
    vi.useFakeTimers();
    const store = new Hermes365Store(":memory:");
    let submitCalls = 0;
    try {
      const forwarding = createApprovalForwarding({
        store,
        hermesClient: {
          submitApproval: async () => {
            submitCalls++;
            throw new Error("hermes down");
          },
        } as unknown as HermesGatewayClient,
        proactiveSender: {
          async send() {
            return { activityId: null };
          },
        },
        allowedTenantId: tenantId,
        log: () => undefined,
        enableRetry: true,
      });

      const nonce = generateApprovalNonce();
      const approval = store.createApprovalRequest({
        runId: "r-timer-1",
        profileSlug: "chief-of-staff",
        actionType: "git_push",
        summary: "Timer retry",
        resourceTarget: "origin/main",
        riskLevel: "medium",
        payloadHash: computeApprovalPayloadHash({
          runId: "r-timer-1",
          profileSlug: "chief-of-staff",
          actionType: "git_push",
          resourceTarget: "origin/main",
          summary: "Timer retry",
        }),
        nonce,
        requestedBy: "chief-of-staff",
        ttlSeconds: 3600,
      });
      const decided = store.decideApprovalAtomic({
        id: approval.id,
        nonce,
        decision: "approved",
        decidedByOid: ownerOid,
        expectedPayloadHash: approval.payloadHash,
      });
      if (!decided) throw new Error("decideApprovalAtomic unexpectedly returned null");

      // Initial forward fails and stamps a 30s backoff.
      expect(await forwarding.forwardApprovalDecision(decided, "approved")).toBe(false);
      expect(submitCalls).toBe(1);
      expect(store.getApprovalRequest(approval.id)?.forwardAttempts).toBe(1);

      // Startup sweep at +1s: not due yet, no extra attempt.
      await vi.advanceTimersByTimeAsync(1_000);
      expect(submitCalls).toBe(1);

      // 30s tick after backoff elapses: exactly one retry attempt.
      await vi.advanceTimersByTimeAsync(30_000);
      expect(submitCalls).toBe(2);
      expect(store.getApprovalRequest(approval.id)?.forwardAttempts).toBe(2);
    } finally {
      store.close();
      vi.useRealTimers();
    }
  });
});

describe("approval lifecycle soak (store + forwarding factory)", () => {
  it("soak: decide-once + bounded attempts + dead-letter across 100 approvals", async () => {
    const store = new Hermes365Store(":memory:");
    const forwarding = createApprovalForwarding({
      store,
      hermesClient: {
        submitApproval: async () => {
          throw new Error("hermes down");
        },
      } as unknown as HermesGatewayClient,
      proactiveSender: {
        async send() {
          return { activityId: null };
        },
      },
      allowedTenantId: tenantId,
      log: () => undefined,
    });
    try {
      const N = 100;
      const decided: Array<{ id: string }> = [];
      for (let i = 0; i < N; i++) {
        const runId = `soak-${i}`;
        const nonce = generateApprovalNonce();
        const approval = store.createApprovalRequest({
          runId,
          profileSlug: "chief-of-staff",
          actionType: "git_push",
          summary: "Soak approval",
          resourceTarget: "origin/main",
          riskLevel: "medium",
          payloadHash: computeApprovalPayloadHash({
            runId,
            profileSlug: "chief-of-staff",
            actionType: "git_push",
            resourceTarget: "origin/main",
            summary: "Soak approval",
          }),
          nonce,
          requestedBy: "chief-of-staff",
          ttlSeconds: 3600,
        });
        const first = store.decideApprovalAtomic({
          id: approval.id,
          nonce,
          decision: "approved",
          decidedByOid: ownerOid,
          expectedPayloadHash: approval.payloadHash,
        });
        if (!first) throw new Error("decideApprovalAtomic unexpectedly returned null");
        // Replay with the same nonce must not decide again.
        expect(
          store.decideApprovalAtomic({
            id: approval.id,
            nonce,
            decision: "approved",
            decidedByOid: ownerOid,
            expectedPayloadHash: approval.payloadHash,
          }),
        ).toBeNull();
        // Hermes is down: forward fails, exactly one attempt recorded.
        expect(await forwarding.forwardApprovalDecision(first, "approved")).toBe(false);
        decided.push({ id: approval.id });
      }
      // Drive every approval to the dead-letter bound (attempts 2..10).
      for (const { id } of decided) {
        for (let attempt = 1; attempt < 10; attempt++) store.recordApprovalForwardAttempt(id);
      }
      expect(store.countDeadLetteredApprovals()).toBe(N);
      for (const { id } of decided.slice(0, 3)) {
        const row = store.getApprovalRequest(id);
        expect(row?.forwardingStatus).toBe("dead");
        expect(row?.forwardAttempts).toBe(10);
      }
      // No decided approval remains pending-forwardable.
      expect(store.listUnforwardedDecisions(200, "2999-01-01T00:00:00.000Z")).toHaveLength(0);
    } finally {
      store.close();
    }
  });
});

describe("HermesGatewayClient.reconcileActiveRuns (bounded concurrency)", () => {
  it("bounds simultaneous getRun calls, preserves order, maps per-run errors", async () => {
    const client = new HermesGatewayClient({ baseUrl: "http://127.0.0.1:9", apiServerKey: "test-key" });
    let inFlight = 0;
    let maxInFlight = 0;
    client.getRun = async (_profileSlug: string, runId: string): Promise<RunStatus> => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      if (runId === "bad") throw new HermesApiError("run not found", 404);
      return { runId, status: "running" } as unknown as RunStatus;
    };
    const runs = ["r1", "bad", "r2", "r3", "r4", "r5"].map((runId) => ({ profileSlug: "chief-of-staff", runId }));
    const results = await client.reconcileActiveRuns(runs, { maxConcurrent: 2 });
    expect(maxInFlight).toBeLessThanOrEqual(2);
    expect(results.map((r) => r.runId)).toEqual(["r1", "bad", "r2", "r3", "r4", "r5"]);
    expect(results[1]).toMatchObject({ reachable: false, errorStatus: 404, status: null });
    expect(results[0]).toMatchObject({ reachable: true });
    expect(results[5]).toMatchObject({ reachable: true });
  });
});

describe("scheduled jobs CRUD routes (PATCH/DELETE)", () => {
  it("owner can PATCH a job; empty patch 400s; viewer is denied", async () => {
    const h = await buildHarness({ verifyBot: true });
    const ownerHeaders = { Authorization: `Bearer ${h.ownerToken}`, "Content-Type": "application/json" };
    const bad = await fetch(`${h.base}/api/v1/jobs/job-1`, {
      method: "PATCH",
      headers: ownerHeaders,
      body: JSON.stringify({}),
    });
    expect(bad.status).toBe(400);

    const ok = await fetch(`${h.base}/api/v1/jobs/job-1`, {
      method: "PATCH",
      headers: ownerHeaders,
      body: JSON.stringify({ name: "Nightly", schedule: "0 2 * * *", prompt: "Do the thing" }),
    });
    expect(ok.status).toBe(200);

    const viewer = await fetch(`${h.base}/api/v1/jobs/job-1`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${h.viewerToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Nightly" }),
    });
    expect(viewer.status).toBe(403);
  });

  it("rename + model-lock routes: collaborator-gated, validated, owner succeeds", async () => {
    const h = await buildHarness({ verifyBot: true });
    const base = `${h.base}/api/v1/agents/chief-of-staff/sessions/sess-1`;
    const ownerJson = { Authorization: `Bearer ${h.ownerToken}`, "Content-Type": "application/json" };
    const collabJson = { Authorization: `Bearer ${h.collaboratorToken}`, "Content-Type": "application/json" };

    const renamed = await fetch(base, {
      method: "PATCH",
      headers: collabJson,
      body: JSON.stringify({ title: "Renamed session" }),
    });
    expect(renamed.status).toBe(200);

    const viewerPatch = await fetch(base, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${h.viewerToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Nope" }),
    });
    expect(viewerPatch.status).toBe(403);

    const badModel = await fetch(`${base}/model`, {
      method: "POST",
      headers: ownerJson,
      body: JSON.stringify({}),
    });
    expect(badModel.status).toBe(400);

    const locked = await fetch(`${base}/model`, {
      method: "POST",
      headers: collabJson,
      body: JSON.stringify({ model: "gpt-test" }),
    });
    expect(locked.status).toBe(200);
  });

  it("authenticated caller can GET a single job (edit prefill); unauthenticated is 401", async () => {
    const h = await buildHarness({ verifyBot: true });
    const ok = await fetch(`${h.base}/api/v1/jobs/job-1?profile=chief-of-staff`, {
      headers: { Authorization: `Bearer ${h.collaboratorToken}` },
    });
    expect(ok.status).toBe(200);
    const unauthed = await fetch(`${h.base}/api/v1/jobs/job-1`);
    expect(unauthed.status).toBe(401);
  });

  it("owner can DELETE a job", async () => {
    const h = await buildHarness({ verifyBot: true });
    const res = await fetch(`${h.base}/api/v1/jobs/job-1?profile=chief-of-staff`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${h.ownerToken}` },
    });
    expect(res.status).toBe(200);
  });
});

describe("log tiering for expected signed-out traffic", () => {
  it("missing-header 401s log at debug (no warn spam); invalid tokens still warn", async () => {
    const h = await buildHarness({ verifyBot: true });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      warnSpy.mockClear();
      logSpy.mockClear();
      const unauthed = await fetch(`${h.base}/api/v1/agents`);
      expect(unauthed.status).toBe(401);
      // Neither http.error nor http.request may surface at warn for this.
      const warnText = warnSpy.mock.calls.map((c) => String(c[0])).join("\n");
      expect(warnText).not.toContain("Missing Authorization header");
      expect(warnText).not.toContain('"path":"/api/v1/agents"');

      warnSpy.mockClear();
      const badToken = await fetch(`${h.base}/api/v1/agents`, {
        headers: { Authorization: "Bearer not-a-real-token" },
      });
      expect(badToken.status).toBe(401);
      const badWarnText = warnSpy.mock.calls.map((c) => String(c[0])).join("\n");
      expect(badWarnText).toContain("http.error");
    } finally {
      warnSpy.mockRestore();
      logSpy.mockRestore();
    }
  });
});

describe("SPA static serving + CSP", () => {
  it("missing build assets 404 (no HTML fallback); client routes serve index; CSP allows Teams CDN", async () => {
    const h = await buildHarness({ verifyBot: true });

    const missing = await fetch(`${h.base}/app/assets/definitely-missing-123.js`);
    expect(missing.status).toBe(404);
    expect(missing.headers.get("content-type") ?? "").not.toContain("text/html");

    const route = await fetch(`${h.base}/app/some/client/route`);
    expect(route.status).toBe(200);
    expect(route.headers.get("content-type") ?? "").toContain("text/html");
    expect(route.headers.get("cache-control") ?? "").toContain("no-cache");
    const csp = route.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("https://res.cdn.office.net");

    const html = await (await fetch(`${h.base}/app/`)).text();
    const assetPath = html.match(/\/app\/assets\/[^"]+\.js/)?.[0];
    expect(assetPath).toBeTruthy();
    if (assetPath) {
      const asset = await fetch(`${h.base}${assetPath}`);
      expect(asset.status).toBe(200);
      expect(asset.headers.get("cache-control") ?? "").toContain("immutable");
    }
  });

  it("serves immutable assets gzipped when the client accepts gzip (raw wire bytes)", async () => {
    const h = await buildHarness({ verifyBot: true });

    const html = await (await fetch(`${h.base}/app/`)).text();
    const assetPath = html.match(/\/app\/assets\/[^"]+\.js/)?.[0];
    expect(assetPath).toBeTruthy();
    if (!assetPath) return;

    const rawGet = (path: string, headers: Record<string, string>, method: "GET" | "HEAD" = "GET") =>
      new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>(
        (resolvePromise, rejectPromise) => {
          const req = http.get(new URL(path, h.base), { headers, method }, (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () =>
              resolvePromise({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }),
            );
          });
          req.on("error", rejectPromise);
        },
      );

    const uncompressed = await rawGet(assetPath, { "Accept-Encoding": "identity" });
    expect(uncompressed.status).toBe(200);
    expect(uncompressed.headers["content-encoding"]).toBeUndefined();
    expect(uncompressed.body.length).toBeGreaterThan(0);

    const gzipped = await rawGet(assetPath, { "Accept-Encoding": "gzip" });
    expect(gzipped.status).toBe(200);
    expect(gzipped.headers["content-encoding"]).toBe("gzip");
    expect(gzipped.headers.vary ?? "").toContain("Accept-Encoding");
    expect(gzipped.headers["cache-control"] ?? "").toContain("immutable");
    expect(Number(gzipped.headers["content-length"])).toBe(gzipped.body.length);
    expect(gzipped.body.length).toBeLessThan(uncompressed.body.length);
    expect(gzipped.body[0]).toBe(0x1f);
    expect(gzipped.body[1]).toBe(0x8b);

    const brotli = await rawGet(assetPath, { "Accept-Encoding": "br" });
    expect(brotli.status).toBe(200);
    expect(brotli.headers["content-encoding"]).toBe("br");
    expect(brotli.headers.vary ?? "").toContain("Accept-Encoding");
    expect(brotli.headers["cache-control"] ?? "").toContain("immutable");
    expect(Number(brotli.headers["content-length"])).toBe(brotli.body.length);
    expect(brotli.body.length).toBeLessThan(gzipped.body.length);
    // Brotli has no fixed magic header (28 b5 2f fd is the zstd magic); its
    // first byte encodes the window size, so verify by round-trip
    // decompression to the identity bytes instead, and that the wire bytes
    // are not a gzip stream.
    expect(brotli.body[0]).not.toBe(0x1f);
    expect(brotliDecompressSync(brotli.body).equals(uncompressed.body)).toBe(true);
    // Same weak stat ETag as the gzip variant; Vary separates them.
    expect(brotli.headers.etag).toBe(gzipped.headers.etag);

    // Brotli preferred when both are offered; br;q=0 falls back to gzip.
    const both = await rawGet(assetPath, { "Accept-Encoding": "gzip, br" });
    expect(both.headers["content-encoding"]).toBe("br");
    expect(both.body.length).toBe(brotli.body.length);
    const brQ0 = await rawGet(assetPath, { "Accept-Encoding": "br;q=0, gzip" });
    expect(brQ0.headers["content-encoding"]).toBe("gzip");

    const headBr = await rawGet(assetPath, { "Accept-Encoding": "br" }, "HEAD");
    expect(headBr.status).toBe(200);
    expect(headBr.headers["content-encoding"]).toBe("br");
    expect(Number(headBr.headers["content-length"])).toBe(brotli.body.length);
    expect(headBr.body.length).toBe(0);

    const head = await rawGet(assetPath, { "Accept-Encoding": "gzip" }, "HEAD");
    expect(head.status).toBe(200);
    expect(head.headers["content-encoding"]).toBe("gzip");
    expect(Number(head.headers["content-length"])).toBe(gzipped.body.length);
    expect(head.body.length).toBe(0);
  });
});

describe("audit remediation: stream lifetime + restore staging (REL-1/REL-2)", () => {
  it("ends a pinned run-event stream at the configured max lifetime without a failure event", async () => {
    const h = await buildHarness({ runStreamMaxLifetimeMs: 800 });
    const headers = { Authorization: `Bearer ${h.ownerToken}` };
    const url = `${h.base}/api/v1/runs/run-hang/events?profile=chief-of-staff`;
    const res = await fetch(url, { headers });
    expect(res.status).toBe(200);
    const text = await Promise.race([
      res.text(),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("stream did not end at lifetime bound")), 8_000)),
    ]);
    expect(text).toContain("delta");
    expect(text).toContain("stream_expired");
    expect(text).not.toContain("event: failed");
    // Slot freed by the lifetime end: a fresh stream is admitted.
    const res2 = await fetch(url, { headers });
    expect(res2.status).toBe(200);
    await res2.body?.cancel().catch(() => undefined);
  });

  it("restore staging 409s while a restore is pending and stages atomically otherwise", async () => {
    const dir = mkdtempSync(join(tmpdir(), "h365-rel2-"));
    let harness: Awaited<ReturnType<typeof buildHarness>> | null = null;
    try {
      const dbPath = join(dir, "hermes365.db");
      const h = await buildHarness({ dbPath });
      harness = h;
      await h.store.backupTo(join(dir, "backups", "hermes365-a.db"));
      const headers = { Authorization: `Bearer ${h.ownerToken}`, "Content-Type": "application/json" };
      const body = JSON.stringify({ backupFile: "hermes365-a.db", confirmed: true });

      writeFileSync(`${dbPath}.restore-pending`, "stale");
      const conflict = await fetch(`${h.base}/api/v1/system/restore`, { method: "POST", headers, body });
      expect(conflict.status).toBe(409);
      expect(((await conflict.json()) as { code?: string }).code).toBe("RESTORE_ALREADY_PENDING");

      rmSync(`${dbPath}.restore-pending`);
      const ok = await fetch(`${h.base}/api/v1/system/restore`, { method: "POST", headers, body });
      expect(ok.status).toBe(200);
      expect(existsSync(`${dbPath}.restore-pending`)).toBe(true);
      expect(readdirSync(dir).filter((f) => f.includes(".tmp-"))).toEqual([]);
    } finally {
      // Windows cannot unlink an open SQLite file (EBUSY): close first.
      // (The harness afterEach close is idempotent via the store's
      // closed flag.)
      harness?.store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("requeues a dead-lettered approval forward on owner request (REL-3)", async () => {
    const h = await buildHarness();
    const seedDead = (decision: "approved" | "denied", runId: string) => {
      const nonce = generateApprovalNonce();
      const approval = h.store.createApprovalRequest({
        runId,
        profileSlug: "chief-of-staff",
        actionType: "git_push",
        summary: "Push",
        resourceTarget: "origin/main",
        riskLevel: "high",
        payloadHash: computeApprovalPayloadHash({
          runId,
          profileSlug: "chief-of-staff",
          actionType: "git_push",
          resourceTarget: "origin/main",
          summary: "Push",
        }),
        nonce,
        requestedBy: "chief-of-staff",
        ttlSeconds: 3600,
      });
      const decided = h.store.decideApprovalAtomic({
        id: approval.id,
        nonce,
        decision,
        decidedByOid: ownerOid,
        expectedPayloadHash: approval.payloadHash,
      });
      if (!decided) throw new Error("seed decide failed");
      for (let i = 0; i < 10; i++) h.store.recordApprovalForwardAttempt(approval.id);
      expect(h.store.getApprovalRequest(approval.id)?.forwardingStatus).toBe("dead");
      return approval;
    };

    const approved = seedDead("approved", "r-requeue-1");
    const denied = seedDead("denied", "r-requeue-2");

    // Viewer cannot requeue.
    const viewerRes = await fetch(`${h.base}/api/v1/approvals/${approved.id}/requeue`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.viewerToken}` },
    });
    expect(viewerRes.status).toBe(403);

    // Owner requeue forwards immediately (mock gateway accepts approvals).
    const res = await fetch(`${h.base}/api/v1/approvals/${approved.id}/requeue`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.ownerToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; forwarded: boolean };
    expect(body.forwarded).toBe(true);
    expect(h.store.getApprovalRequest(approved.id)?.forwardingStatus).toBe("forwarded");

    // No longer dead: a second requeue conflicts.
    const again = await fetch(`${h.base}/api/v1/approvals/${approved.id}/requeue`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.ownerToken}` },
    });
    expect(again.status).toBe(409);

    // Denied decisions requeue the same way (forwarded as a denial upstream).
    const res2 = await fetch(`${h.base}/api/v1/approvals/${denied.id}/requeue`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.ownerToken}` },
    });
    expect(res2.status).toBe(200);
    expect(((await res2.json()) as { forwarded: boolean }).forwarded).toBe(true);
    expect(h.store.getApprovalRequest(denied.id)?.forwardingStatus).toBe("forwarded");
  });
});
