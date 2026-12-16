import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { AllowlistPolicy, computeApprovalPayloadHash, EntraJwtVerifier } from "@hermes365/auth";
import { HermesGatewayClient } from "@hermes365/hermes-client";
import { Hermes365Store } from "@hermes365/persistence";
import { HermesCliBridge } from "@hermes365/project-management";
import { createIntegrationApp } from "../services/integration/src/app.js";
import { ConfiguredTunnelProvider } from "../services/integration/src/tunnel.js";

/**
 * Route-level coverage for the Hermes API remediation surfaces: jobs field
 * passthrough, session paging/search beyond the gateway's default page,
 * swarm argv, project bind-board, worktree prune, cron notepad, approvals
 * verdict mapping, the plugin diag callback, and approval gateway-identity
 * persistence. The Hermes gateway is a recording HTTP mock; the CLI bridge
 * runner is fake. These are mocked contract tests, not live-gateway tests.
 */

const tenantId = "11111111-1111-1111-1111-111111111111";
const clientId = "22222222-2222-2222-2222-222222222222";
const ownerOid = "33333333-3333-3333-3333-333333333333";

const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

type GatewayCall = { method: string; url: string; body: Record<string, unknown> | null };

async function buildHarness() {
  const gatewayCalls: GatewayCall[] = [];
  const ALL_SESSIONS = Array.from({ length: 55 }, (_, i) => ({ id: `s${i}`, title: `Session ${i}` }));
  const mockHermes = http.createServer((req, res) => {
    const url = req.url ?? "";
    const parsed = new URL(url, "http://127.0.0.1");
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c as Buffer));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let body: Record<string, unknown> | null = null;
      try {
        body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      } catch {
        body = null;
      }
      gatewayCalls.push({ method: req.method ?? "GET", url, body });
      const json = (code: number, payload: unknown) => {
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      const path = parsed.pathname;
      if (path.endsWith("/health/detailed")) return json(200, { status: "ok", version: "0.23.1" });
      if (path.endsWith("/v1/capabilities")) return json(200, { features: { run_submission: true } });
      if (path.endsWith("/v1/skills")) {
        return json(200, {
          object: "list",
          data: [{ name: "gateway-skill", description: "from gateway", category: "cat" }],
        });
      }
      if (path.endsWith("/api/jobs") && req.method === "POST") return json(201, { job: { id: "job-1" } });
      if (path.endsWith("/api/sessions") && (req.method === "GET" || !req.method)) {
        const limit = Number(parsed.searchParams.get("limit") ?? 50);
        const offset = Number(parsed.searchParams.get("offset") ?? 0);
        return json(200, {
          object: "list",
          data: ALL_SESSIONS.slice(offset, offset + limit),
          limit,
          offset,
          has_more: offset + limit < ALL_SESSIONS.length,
        });
      }
      if (path.endsWith("/approval")) return json(200, { object: "hermes.run.approval_response", resolved: 1 });
      if (/\/v1\/runs\/[^/]+$/.test(path) && req.method === "GET") {
        return json(200, {
          run_id: "run-web-1",
          status: "waiting_for_approval",
          execution_generation: 2,
          pending_controls: [{ kind: "approval", prompt_id: "req-web-1", execution_generation: 2 }],
        });
      }
      const msgMatch = /\/api\/sessions\/([^/]+)\/messages$/.exec(path);
      if (msgMatch) {
        const content = msgMatch[1] === "s54" ? "the needle is here" : "plain content";
        return json(200, { object: "list", data: [{ role: "user", content }], pagination: {} });
      }
      return json(404, { error: `unmocked ${req.method} ${path}` });
    });
  });
  await new Promise<void>((r) => mockHermes.listen(0, "127.0.0.1", r));
  const mockUrl = `http://127.0.0.1:${(mockHermes.address() as AddressInfo).port}`;

  const cliCalls: string[][] = [];
  const cliBridge = new HermesCliBridge({
    runner: async (_bin, args) => {
      cliCalls.push([...args]);
      if (args.includes("test") && args.includes("approvals")) {
        const err = new Error("exit 2") as Error & { stdout?: string; code?: number };
        err.stdout = '{"verdict":"ask"}';
        err.code = 2;
        throw err;
      }
      if (args.includes("--json") && args.includes("list")) return { stdout: "[]", stderr: "" };
      return { stdout: "ok-out", stderr: "" };
    },
  });

  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  jwk.kid = "gaps-test-1";
  const ownerToken = await new SignJWT({ oid: ownerOid, tid: tenantId, name: "Tester" })
    .setProtectedHeader({ alg: "RS256", kid: "gaps-test-1" })
    .setIssuer(`https://login.microsoftonline.com/${tenantId}/v2.0`)
    .setAudience(clientId)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey as CryptoKey);

  const store = new Hermes365Store(":memory:");
  const allowlist = new AllowlistPolicy({ allowedTenantId: tenantId, allowedUserOids: [ownerOid] });
  const jwtVerifier = new EntraJwtVerifier({
    tenantId,
    clientId,
    allowlist,
    jwksResolver: createLocalJWKSet({ keys: [jwk] }),
    roleResolver: () => "owner",
  });
  const hermesClient = new HermesGatewayClient({
    baseUrl: mockUrl,
    apiServerKey: "contract-test-key-1234567890",
    cliProbe: async () => false,
  });
  const { app, diagApp, localDiagToken } = createIntegrationApp({
    config: {
      host: "127.0.0.1",
      port: 0,
      localDiagPort: 0,
      publicBaseUrl: "https://mac.tailnet.ts.net",
      hermesHome: "/tmp/unused",
      hermesGatewayUrl: mockUrl,
      hermesApiServerKey: "contract-test-key-1234567890",
      defaultChiefOfStaffSlug: "chief-of-staff",
      dbPath: ":memory:",
      entraTenantId: tenantId,
      entraClientId: clientId,
      allowedTenantId: tenantId,
      allowedUserOids: [ownerOid],
      botAppId: "",
      botAppPassword: "",
      botTenantId: "",
      tunnelProvider: "none",
      maxConcurrentRuns: 3,
      kanbanWatchMaxBoards: 32,
      approvalTtlSeconds: 3600,
      trustProxy: false,
      logLevel: "info",
    },
    store,
    hermesClient,
    jwtVerifier,
    allowlist,
    tunnelProvider: new ConfiguredTunnelProvider("none", "http://127.0.0.1:3978"),
    proactiveSender: {
      async send() {
        return { activityId: null };
      },
    },
    discoverProfiles: () => [],
    cliBridge,
  });

  const server = http.createServer(app);
  const diagServer = http.createServer(diagApp);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => diagServer.listen(0, "127.0.0.1", r));
  closers.push(() => {
    server.close();
    diagServer.close();
    mockHermes.close();
    store.close();
  });

  const now = new Date().toISOString();
  store.upsertProject({
    id: "proj-1",
    slug: "atlas",
    name: "Atlas",
    description: "",
    status: "active",
    priority: "medium",
    hermesProjectSlug: "atlas",
    hermesKanbanBoard: "atlas-board",
    teamsChannelId: null,
    teamsTeamId: null,
    localWorkspacePath: null,
    gitRepoPath: "/repos/atlas",
    sharepointSiteId: null,
    plannerPlanId: null,
    approvalPolicy: "standard",
    chiefAgentSlug: "chief-of-staff",
    createdAt: now,
    updatedAt: now,
  });

  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const diagBase = `http://127.0.0.1:${(diagServer.address() as AddressInfo).port}`;
  const auth = { Authorization: `Bearer ${ownerToken}`, "Content-Type": "application/json" };
  return { base, diagBase, localDiagToken, auth, gatewayCalls, cliCalls, store };
}

describe("Hermes API remediation routes", () => {
  it("forwards extended job-create fields to the gateway", async () => {
    const h = await buildHarness();
    const res = await fetch(`${h.base}/api/v1/jobs`, {
      method: "POST",
      headers: h.auth,
      body: JSON.stringify({
        name: "Daily",
        schedule: "0 9 * * *",
        prompt: "brief me",
        deliver: "origin",
        skills: ["news"],
        repeat: 3,
        paused: true,
        pausedReason: "later",
      }),
    });
    expect(res.status).toBe(201);
    const call = h.gatewayCalls.find((c) => c.url.endsWith("/api/jobs") && c.method === "POST");
    expect(call?.body).toMatchObject({
      name: "Daily",
      deliver: "origin",
      skills: ["news"],
      repeat: 3,
      paused: true,
      paused_reason: "later",
    });
  });

  it("pages sessions through the gateway instead of the silent 50-cap", async () => {
    const h = await buildHarness();
    const res = await fetch(`${h.base}/api/v1/agents/chief-of-staff/sessions?limit=2&offset=0`, { headers: h.auth });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sessions: unknown[]; hasMore: boolean };
    expect(body.sessions).toHaveLength(2);
    expect(body.hasMore).toBe(true);
    expect(h.gatewayCalls.some((c) => c.url.includes("limit=2"))).toBe(true);
  });

  it("content search scans beyond the first gateway page", async () => {
    const h = await buildHarness();
    const res = await fetch(`${h.base}/api/v1/agents/chief-of-staff/sessions/search?q=needle`, { headers: h.auth });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { hits: Array<{ sessionId: string }>; total: number };
    expect(body.total).toBe(55);
    expect(body.hits.map((x) => x.sessionId)).toContain("s54");
  });

  it("merges gateway skills into the skills listing", async () => {
    const h = await buildHarness();
    const res = await fetch(`${h.base}/api/v1/agents/chief-of-staff/skills`, { headers: h.auth });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { skills: Array<{ slug: string }> };
    expect(body.skills.map((s) => s.slug)).toContain("gateway-skill");
  });

  it("swarm route passes verifier/synthesizer/workers to the CLI", async () => {
    const h = await buildHarness();
    const res = await fetch(`${h.base}/api/v1/projects/proj-1/kanban/swarm`, {
      method: "POST",
      headers: h.auth,
      body: JSON.stringify({
        goal: "Ship it",
        verifier: "qa-bot",
        synthesizer: "chief-of-staff",
        workers: [{ profile: "builder", title: "API" }],
      }),
    });
    expect(res.status).toBe(201);
    const swarm = h.cliCalls.find((a) => a.includes("swarm"));
    expect(swarm).toBeDefined();
    expect(swarm).toContain("--verifier");
    expect(swarm).toContain("qa-bot");
    expect(swarm).toContain("--synthesizer");
    expect(swarm).toContain("builder:API");
    expect(swarm).toContain("--json");
  });

  it("bind-board op pushes the binding into Hermes and the local store", async () => {
    const h = await buildHarness();
    const res = await fetch(`${h.base}/api/v1/projects/proj-1/hermes-ops`, {
      method: "POST",
      headers: h.auth,
      body: JSON.stringify({ action: "bind-board", boardSlug: "atlas-board-v2" }),
    });
    expect(res.status).toBe(200);
    expect(h.cliCalls).toContainEqual(["project", "bind-board", "atlas", "atlas-board-v2"]);
    const body = (await res.json()) as { project: { hermesKanbanBoard: string | null } };
    expect(body.project.hermesKanbanBoard).toBe("atlas-board-v2");
  });

  it("worktree prune defaults to dry-run and is repo-scoped", async () => {
    const h = await buildHarness();
    const res = await fetch(`${h.base}/api/v1/projects/proj-1/worktrees/prune`, {
      method: "POST",
      headers: h.auth,
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    const prune = h.cliCalls.find((a) => a.includes("prune"));
    expect(prune).toContain("--dry-run");
    expect(prune).toContain("--repo");
    expect(prune).toContain("/repos/atlas");
  });

  it("approvals test maps exit code 2 to verdict=ask", async () => {
    const h = await buildHarness();
    const res = await fetch(`${h.base}/api/v1/system/hermes/approvals/test`, {
      method: "POST",
      headers: h.auth,
      body: JSON.stringify({ command: "rm -rf build" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { verdict: string; exitCode: number };
    expect(body).toMatchObject({ verdict: "ask", exitCode: 2 });
  });

  it("cron notepad set reaches the CLI bridge with validated argv", async () => {
    const h = await buildHarness();
    const res = await fetch(`${h.base}/api/v1/cron/jobs/job-1/notepad`, {
      method: "POST",
      headers: h.auth,
      body: JSON.stringify({ action: "set", key: "last-run", value: "ok" }),
    });
    expect(res.status).toBe(200);
    expect(h.cliCalls).toContainEqual(["cron", "notepad", "job-1", "set", "last-run", "ok"]);
  });

  it("diag hermes-events requires the local token and audits plugin events", async () => {
    const h = await buildHarness();
    const unauth = await fetch(`${h.diagBase}/local/hermes-events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "kanban_task_completed", taskId: "t_9", boardSlug: "default" }),
    });
    expect(unauth.status).toBe(401);
    const res = await fetch(`${h.diagBase}/local/hermes-events`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${h.localDiagToken}` },
      body: JSON.stringify({ kind: "kanban_task_completed", taskId: "t_9", boardSlug: "default" }),
    });
    expect(res.status).toBe(202);
    const audit = h.store.listAuditEvents(20);
    expect(audit.some((e) => e.action === "hermes_event.kanban_task_completed")).toBe(true);
  });

  it("web decide route persists and forwards the chosen gateway scope", async () => {
    const h = await buildHarness();
    const nonce = "n".repeat(32);
    h.store.createApprovalRequest({
      id: "req-web-1",
      runId: "run-web-1",
      profileSlug: "chief-of-staff",
      actionType: "tool_execution",
      summary: "Do thing",
      resourceTarget: "local",
      riskLevel: "high",
      payloadHash: computeApprovalPayloadHash({
        runId: "run-web-1",
        profileSlug: "chief-of-staff",
        actionType: "tool_execution",
        resourceTarget: "local",
        summary: "Do thing",
      }),
      nonce,
      requestedBy: "chief-of-staff",
      ttlSeconds: 3600,
      gatewayRequestId: "req-web-1",
      gatewayChoices: ["once", "session", "deny"],
      executionGeneration: 2,
    });
    const res = await fetch(`${h.base}/api/v1/approvals/req-web-1/decide`, {
      method: "POST",
      headers: h.auth,
      body: JSON.stringify({ decision: "approved", nonce, choice: "session" }),
    });
    expect(res.status).toBe(200);
    const row = h.store.getApprovalRequest("req-web-1");
    expect(row?.decisionChoice).toBe("session");
    const approvalCall = h.gatewayCalls.find((c) => c.url.endsWith("/approval"));
    expect(approvalCall?.body).toMatchObject({ choice: "session", request_id: "req-web-1" });
  });

  it("persists gateway approval identity and validates decision scope", async () => {
    const store = new Hermes365Store(":memory:");
    try {
      const created = store.createApprovalRequest({
        id: "req-1",
        runId: "run-1",
        profileSlug: "chief-of-staff",
        actionType: "tool_execution",
        summary: "Do thing",
        resourceTarget: "local",
        riskLevel: "high",
        payloadHash: "a".repeat(64),
        nonce: "n".repeat(32),
        requestedBy: "chief-of-staff",
        ttlSeconds: 3600,
        gatewayRequestId: "req-1",
        gatewayChoices: ["once", "session", "deny"],
        executionGeneration: 4,
      });
      expect(created.gatewayRequestId).toBe("req-1");
      expect(created.gatewayChoices).toEqual(["once", "session", "deny"]);
      expect(created.executionGeneration).toBe(4);
      // Scope the gateway never offered is refused atomically.
      expect(
        store.decideApprovalAtomic({
          id: "req-1",
          nonce: "n".repeat(32),
          decision: "approved",
          decidedByOid: "owner-1",
          choice: "always",
        }),
      ).toBeNull();
      const decided = store.decideApprovalAtomic({
        id: "req-1",
        nonce: "n".repeat(32),
        decision: "approved",
        decidedByOid: "owner-1",
        choice: "session",
      });
      expect(decided?.decisionChoice).toBe("session");
      expect(decided?.status).toBe("approved");
    } finally {
      store.close();
    }
  });
});
