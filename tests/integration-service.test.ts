import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { AllowlistPolicy, EntraJwtVerifier } from "@hermes365/auth";
import { HermesGatewayClient } from "@hermes365/hermes-client";
import { Hermes365Store } from "@hermes365/persistence";
import type { OutgoingTeamsMessage, ProactiveSender } from "@hermes365/teams-adapter";
import { createIntegrationApp } from "../services/integration/src/app.js";
import { ConfiguredTunnelProvider } from "../services/integration/src/tunnel.js";

describe("Phase 1 Integration Service + Mocked Hermes Gateway E2E", () => {
  const tenantId = "11111111-1111-1111-1111-111111111111";
  const clientId = "22222222-2222-2222-2222-222222222222";
  const ownerOid = "33333333-3333-3333-3333-333333333333";
  const apiKey = "test-hermes-api-server-key-strong-1234";

  let mockHermesServer: http.Server;
  let mockHermesUrl = "";
  let integrationServer: http.Server;
  let integrationUrl = "";
  let validToken = "";
  let store: Hermes365Store;
  const proactiveMessages: OutgoingTeamsMessage[] = [];
  const submittedApprovals: Array<Record<string, unknown>> = [];

  beforeAll(async () => {
    // 1. Start mock Hermes v0.23.1 gateway on loopback
    mockHermesServer = http.createServer((req, res) => {
      if (req.headers.authorization !== `Bearer ${apiKey}`) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }

      if (req.url === "/health/detailed") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ok", version: "0.23.1" }));
        return;
      }
      if (req.url === "/v1/capabilities") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ runs: true, profile_multiplexing: true, room_grants: true, jobs: true }));
        return;
      }
      if (req.method === "POST" && req.url === "/p/chief-of-staff/v1/runs") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ run_id: "run-mock-1", status: "running", session_id: "sess-1" }));
        return;
      }
      if (req.method === "GET" && (req.url ?? "").split("?")[0] === "/p/chief-of-staff/api/sessions") {
        // 150 sessions: exercises search pagination (route pages the gateway
        // at limit=200 and scans in 100-session windows).
        const parsed = new URL(req.url ?? "", "http://127.0.0.1");
        const limit = Number(parsed.searchParams.get("limit") ?? 50);
        const offset = Number(parsed.searchParams.get("offset") ?? 0);
        const all = Array.from({ length: 150 }, (_, i) => ({ id: `s${i + 1}`, title: `Session ${i + 1}` }));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            object: "list",
            data: all.slice(offset, offset + limit),
            limit,
            offset,
            has_more: offset + limit < all.length,
          }),
        );
        return;
      }
      const sessMsgs =
        req.method === "GET"
          ? ((req.url ?? "").split("?")[0] ?? "").match(/^\/p\/chief-of-staff\/api\/sessions\/([^/]+)\/messages$/)
          : null;
      if (sessMsgs) {
        const sid = sessMsgs[1] ?? "";
        const text =
          sid === "s5" ? "first page has a needle here" : sid === "s120" ? "second page needle here" : "benign chatter";
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ messages: [{ role: "assistant", content: text }] }));
        return;
      }
      if (req.method === "GET" && req.url === "/p/chief-of-staff/v1/runs/run-hang/events") {
        // Pinned stream: one ping event (flushes headers through the service),
        // then never ends on its own (stream-cap test).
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
      if (req.method === "GET" && req.url === "/p/chief-of-staff/v1/runs/run-mock-1/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(
          `event: approval_required\ndata: ${JSON.stringify({
            type: "approval_required",
            approval_id: "appr-mock-1",
            action_type: "git_push",
            summary: "Push branch feature/phase-1",
            resource_target: "origin/feature/phase-1",
            risk_level: "high",
          })}\n\n`,
        );
        res.write(
          `event: completed\ndata: ${JSON.stringify({
            type: "completed",
            output_text:
              "<think>hidden</think>Chief of Staff briefed the portfolio. Key: sk-proj-123456789012345678901234",
          })}\n\n`,
        );
        res.end();
        return;
      }
      if (req.method === "GET" && req.url === "/p/chief-of-staff/v1/runs/run-web-1/events") {
        // Web-originated run: approval_required must become a decidable local row.
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(
          `event: approval.request\ndata: ${JSON.stringify({
            event: "approval.request",
            request_id: "appr-web-1",
            command: "git push origin feature/web",
            description: "Push branch feature/web",
            choices: ["once", "deny"],
          })}\n\n`,
        );
        res.write(
          `event: completed\ndata: ${JSON.stringify({
            type: "completed",
            output_text: "done waiting",
          })}\n\n`,
        );
        res.end();
        return;
      }
      if (req.method === "POST" && /^\/p\/chief-of-staff\/v1\/runs\/[^/]+\/approval$/.test(req.url ?? "")) {
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
          submittedApprovals.push(JSON.parse(body));
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
        });
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => mockHermesServer.listen(0, "127.0.0.1", resolve));
    mockHermesUrl = `http://127.0.0.1:${(mockHermesServer.address() as AddressInfo).port}`;

    // 2. Mint local RS256 Entra test token
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "int-test-1";
    validToken = await new SignJWT({ oid: ownerOid, tid: tenantId, name: "Owner" })
      .setProtectedHeader({ alg: "RS256", kid: "int-test-1" })
      .setIssuer(`https://login.microsoftonline.com/${tenantId}/v2.0`)
      .setAudience(clientId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    store = new Hermes365Store(":memory:");
    const allowlist = new AllowlistPolicy({
      allowedTenantId: tenantId,
      allowedUserOids: [ownerOid],
    });
    const jwtVerifier = new EntraJwtVerifier({
      tenantId,
      clientId,
      allowlist,
      jwksResolver: createLocalJWKSet({ keys: [jwk] }),
    });
    const hermesClient = new HermesGatewayClient({
      baseUrl: mockHermesUrl,
      apiServerKey: apiKey,
    });
    const proactiveSender: ProactiveSender = {
      async send(msg) {
        proactiveMessages.push(msg);
        return { activityId: null };
      },
    };

    const { app } = createIntegrationApp({
      config: {
        host: "127.0.0.1",
        port: 0,
        localDiagPort: 0,
        publicBaseUrl: "https://mac.tailnet.ts.net",
        hermesHome: "/tmp/unused",
        hermesGatewayUrl: mockHermesUrl,
        hermesApiServerKey: apiKey,
        defaultChiefOfStaffSlug: "chief-of-staff",
        dbPath: ":memory:",
        entraTenantId: tenantId,
        entraClientId: clientId,
        allowedTenantId: tenantId,
        allowedUserOids: [ownerOid],
        botAppId: "",
        botAppPassword: "",
        botTenantId: "",
        tunnelProvider: "tailscale",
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
      tunnelProvider: new ConfiguredTunnelProvider("tailscale", "https://mac.tailnet.ts.net"),
      proactiveSender,
      discoverProfiles: () => [
        {
          slug: "chief-of-staff",
          displayName: "Chief of Staff",
          description: "Routes work across teams.",
          sectionId: "sec-ops",
          sectionName: "Personal Operations",
          model: "deepseek-v4.1-flash",
          provider: "ollama",
          skills: [],
          status: "idle",
          isChiefOfStaff: true,
          activeRunCount: 0,
        },
      ],
      verifyBotRequest: async () => undefined,
    });

    integrationServer = http.createServer(app);
    await new Promise<void>((resolve) => integrationServer.listen(0, "127.0.0.1", resolve));
    integrationUrl = `http://127.0.0.1:${(integrationServer.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    integrationServer?.close();
    mockHermesServer?.close();
    store?.close();
  });

  it("exposes minimal /healthz publicly and enforces Entra auth on /api/v1/*", async () => {
    const healthz = await fetch(`${integrationUrl}/healthz`);
    expect(healthz.status).toBe(200);
    expect(await healthz.json()).toEqual({ status: "ok" });

    const unauth = await fetch(`${integrationUrl}/api/v1/agents`);
    expect(unauth.status).toBe(401);

    const authAgents = await fetch(`${integrationUrl}/api/v1/agents`, {
      headers: { Authorization: `Bearer ${validToken}` },
    });
    expect(authAgents.status).toBe(200);
    const data = (await authAgents.json()) as { agents: Array<{ slug: string }> };
    expect(data.agents[0]?.slug).toBe("chief-of-staff");
  });

  it("routes Teams DM -> Hermes async run -> sanitized proactive card + approval card -> backend-verified approval", async () => {
    const botRes = await fetch(`${integrationUrl}/api/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer mock-bot-jwt" },
      body: JSON.stringify({
        type: "message",
        id: "teams-act-1",
        text: "<at>Hermes 365</at> Give me a portfolio briefing",
        serviceUrl: "https://smba.trafficmanager.net/emea/",
        conversation: { id: "conv-1", tenantId },
        from: { id: "29:abc", aadObjectId: ownerOid },
      }),
    });
    expect(botRes.status).toBe(202);

    // Wait briefly for async SSE delivery
    await new Promise((r) => setTimeout(r, 150));

    expect(proactiveMessages.length).toBe(2);
    const approvalCard = proactiveMessages[0]?.card;
    const responseCard = proactiveMessages[1]?.card;
    expect(JSON.stringify(approvalCard)).toContain("Approval Required");
    expect(JSON.stringify(responseCard)).toContain("Chief of Staff briefed the portfolio.");
    expect(JSON.stringify(responseCard)).not.toContain("hidden");
    expect(JSON.stringify(responseCard)).toContain("[REDACTED_API_KEY]");

    // Approve via authenticated /api/v1/approvals/:id/decide
    const pendingRes = await fetch(`${integrationUrl}/api/v1/approvals`, {
      headers: { Authorization: `Bearer ${validToken}` },
    });
    const pendingData = (await pendingRes.json()) as {
      approvals: Array<{ id: string; nonce: string }>;
    };
    expect(pendingData.approvals).toHaveLength(1);
    const pending = pendingData.approvals[0];
    if (!pending) throw new Error("expected one pending approval");

    const decideRes = await fetch(`${integrationUrl}/api/v1/approvals/${pending.id}/decide`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${validToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        decision: "approved",
        nonce: pending.nonce,
        reason: "Verified in test",
      }),
    });
    expect(decideRes.status).toBe(200);
    expect(submittedApprovals).toHaveLength(1);
    expect(submittedApprovals[0]).toMatchObject({ choice: "once", request_id: "appr-mock-1" });

    // Duplicate Teams activity ID is ignored
    const dupRes = await fetch(`${integrationUrl}/api/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer mock-bot-jwt" },
      body: JSON.stringify({
        type: "message",
        id: "teams-act-1",
        text: "Replay attempt",
        serviceUrl: "https://smba.trafficmanager.net/emea/",
        conversation: { id: "conv-1", tenantId },
        from: { id: "29:abc", aadObjectId: ownerOid },
      }),
    });
    expect(dupRes.status).toBe(200);
    expect((await dupRes.json()).status).toBe("duplicate_ignored");
  });

  it("web-originated approval_required becomes a decidable local approval (no wedged run)", async () => {
    const headers = { Authorization: `Bearer ${validToken}` };
    const streamRes = await fetch(`${integrationUrl}/api/v1/runs/run-web-1/events?profile=chief-of-staff`, {
      headers,
    });
    expect(streamRes.status).toBe(200);
    const body = await streamRes.text();
    expect(body).toContain("approval_required");

    const pendingRes = await fetch(`${integrationUrl}/api/v1/approvals`, { headers });
    const pendingData = (await pendingRes.json()) as {
      approvals: Array<{ id: string; nonce: string; runId: string }>;
    };
    const web = pendingData.approvals.find((a) => a.id === "appr-web-1");
    expect(web, "local approval row mirrored from web run stream").toBeDefined();
    expect(web?.runId).toBe("run-web-1");
    expect(web?.nonce).toBeTruthy();

    const before = submittedApprovals.length;
    const decideRes = await fetch(`${integrationUrl}/api/v1/approvals/appr-web-1/decide`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "approved", nonce: web?.nonce, reason: "Web path verified" }),
    });
    expect(decideRes.status).toBe(200);
    expect(submittedApprovals.length).toBe(before + 1);
    expect(submittedApprovals[submittedApprovals.length - 1]).toMatchObject({
      choice: "once",
      request_id: "appr-web-1",
    });
  });

  it("caps pinned run-event streams at 3 per user with 429 beyond, and frees slots on close", async () => {
    const headers = { Authorization: `Bearer ${validToken}` };
    const url = `${integrationUrl}/api/v1/runs/run-hang/events?profile=chief-of-staff`;
    const controllers: AbortController[] = [];
    try {
      for (let i = 0; i < 3; i++) {
        const c = new AbortController();
        controllers.push(c);
        const res = await fetch(url, { headers, signal: c.signal });
        expect(res.status).toBe(200);
      }
      const fourth = await fetch(url, { headers });
      expect(fourth.status).toBe(429);
      expect(await fourth.json()).toEqual({ error: "Too many run event streams for this user" });

      // Releasing one pinned stream admits a new one on the same user.
      controllers[0]?.abort();
      await new Promise((r) => setTimeout(r, 200));
      const c = new AbortController();
      controllers.push(c);
      const again = await fetch(url, { headers, signal: c.signal });
      expect(again.status).toBe(200);
    } finally {
      for (const c of controllers) c.abort();
    }
  });

  it("serves the filtered token-usage ledger query to owners and validates since", async () => {
    store.recordTokenUsageRun({ runId: "tu-1", profileSlug: "chief-of-staff", projectId: "proj-x", inputTokens: 11 });
    store.recordTokenUsageRun({ runId: "tu-2", profileSlug: "builder", projectId: "proj-y", inputTokens: 22 });
    const headers = { Authorization: `Bearer ${validToken}` };

    const all = await fetch(`${integrationUrl}/api/v1/system/token-usage`, { headers });
    expect(all.status).toBe(200);
    const allBody = (await all.json()) as { runs: Array<{ runId: string }>; count: number };
    expect(allBody.count).toBe(allBody.runs.length);
    expect(allBody.runs.map((r) => r.runId)).toContain("tu-1");

    const filtered = await fetch(`${integrationUrl}/api/v1/system/token-usage?projectId=proj-x`, { headers });
    expect(filtered.status).toBe(200);
    const filteredBody = (await filtered.json()) as { runs: Array<{ runId: string }> };
    expect(filteredBody.runs.map((r) => r.runId)).toEqual(["tu-1"]);

    const bad = await fetch(`${integrationUrl}/api/v1/system/token-usage?since=not-a-date`, { headers });
    expect(bad.status).toBe(400);

    const unauth = await fetch(`${integrationUrl}/api/v1/system/token-usage`);
    expect(unauth.status).toBe(401);
  });

  it("rejects Planner pushes that mismatch the project's bound plan (409) before any Graph call", async () => {
    const now = new Date().toISOString();
    store.upsertProject({
      id: "proj-planner",
      slug: "planner-proj",
      name: "Planner Proj",
      description: "",
      status: "active",
      priority: "medium",
      hermesProjectSlug: null,
      hermesKanbanBoard: null,
      teamsChannelId: null,
      teamsTeamId: null,
      localWorkspacePath: null,
      gitRepoPath: null,
      sharepointSiteId: null,
      plannerPlanId: "bound-plan",
      approvalPolicy: "standard",
      chiefAgentSlug: "chief-of-staff",
      createdAt: now,
      updatedAt: now,
    });
    const headers = { Authorization: `Bearer ${validToken}`, "Content-Type": "application/json" };
    const pushBody = (planId: string) =>
      JSON.stringify({ planId, bucketId: "bucket-1", title: "T", kanbanTaskId: "task-1" });

    const mismatch = await fetch(`${integrationUrl}/api/v1/projects/proj-planner/planner/push`, {
      method: "POST",
      headers,
      body: pushBody("other-plan"),
    });
    expect(mismatch.status).toBe(409);
    expect(await mismatch.json()).toMatchObject({ code: "PLANNER_PLAN_MISMATCH" });

    // Matching plan passes the binding gate (then fails later at the absent
    // Graph token provider in this harness — anything but the mismatch 409).
    const matched = await fetch(`${integrationUrl}/api/v1/projects/proj-planner/planner/push`, {
      method: "POST",
      headers,
      body: pushBody("bound-plan"),
    });
    const matchedBody = (await matched.json().catch(() => ({}))) as { code?: string };
    expect(matchedBody.code).not.toBe("PLANNER_PLAN_MISMATCH");
  });

  it("paginates cross-session content search (offset windows, nextOffset/total, honest truncation)", async () => {
    const headers = { Authorization: `Bearer ${validToken}` };
    const search = async (qs: string) => {
      const res = await fetch(`${integrationUrl}/api/v1/agents/chief-of-staff/sessions/search?${qs}`, { headers });
      expect(res.status).toBe(200);
      return (await res.json()) as {
        hits: Array<{ sessionId: string }>;
        scanned: number;
        failures: number;
        truncated: boolean;
        total: number;
        nextOffset: number | null;
      };
    };

    const page1 = await search("q=needle");
    expect(page1.scanned).toBe(100);
    expect(page1.total).toBe(150);
    expect(page1.nextOffset).toBe(100);
    expect(page1.truncated).toBe(true);
    expect(page1.hits.map((h) => h.sessionId)).toEqual(["s5"]);

    const page2 = await search("q=needle&offset=100");
    expect(page2.scanned).toBe(50);
    expect(page2.nextOffset).toBeNull();
    expect(page2.truncated).toBe(false);
    expect(page2.hits.map((h) => h.sessionId)).toEqual(["s120"]);

    const negative = await search("q=needle&offset=-5");
    expect(negative.scanned).toBe(100);
    expect(negative.nextOffset).toBe(100);

    const short = await search("q=x");
    expect(short).toEqual({ hits: [], scanned: 0, failures: 0, truncated: false, total: 0, nextOffset: null });
  });

  it("posts a worktree verdict card to the bound Teams conversation", async () => {
    const now = new Date().toISOString();
    store.upsertProject({
      id: "proj-verdict",
      slug: "verdict-proj",
      name: "Verdict Proj",
      description: "",
      status: "active",
      priority: "medium",
      hermesProjectSlug: null,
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
    const headers = { Authorization: `Bearer ${validToken}`, "Content-Type": "application/json" };
    const body = JSON.stringify({ branchName: "feat/verdict-test", verdict: "approved" });

    // Note: the shared harness store already holds a mapping from the bot-flow
    // test above, so the NO_TEAMS_CONVERSATION 409 branch (same shape as the
    // discussions post-to-channel guard) is not staged here.
    store.upsertConversationMapping({
      conversationId: "conv-verdict-1",
      channelId: null,
      tenantId,
      serviceUrl: "https://smba.trafficmanager.net/teams/",
      conversationRefJson: "{}",
      hermesSessionKey: "sess-verdict",
      activeProfileSlug: "chief-of-staff",
      projectId: "proj-verdict",
    });
    const before = proactiveMessages.length;
    const bound = await fetch(`${integrationUrl}/api/v1/projects/proj-verdict/worktrees/verdict`, {
      method: "POST",
      headers,
      body,
    });
    expect(bound.status).toBe(200);
    expect(await bound.json()).toMatchObject({ ok: true, verdict: "approved" });
    const sent = proactiveMessages.slice(before);
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0]?.card)).toContain("feat/verdict-test");
    expect(JSON.stringify(sent[0]?.card)).toContain("APPROVED");

    const invalid = await fetch(`${integrationUrl}/api/v1/projects/proj-verdict/worktrees/verdict`, {
      method: "POST",
      headers,
      body: JSON.stringify({ branchName: "x", verdict: "bogus" }),
    });
    expect(invalid.status).toBe(400);

    const unknownProject = await fetch(`${integrationUrl}/api/v1/projects/nope/worktrees/verdict`, {
      method: "POST",
      headers,
      body,
    });
    expect(unknownProject.status).toBe(404);

    // changes_requested coupling: unbound board (or no task on that branch)
    // reports kanbanTransitioned=false without failing the verdict post.
    const changesRequested = await fetch(`${integrationUrl}/api/v1/projects/proj-verdict/worktrees/verdict`, {
      method: "POST",
      headers,
      body: JSON.stringify({ branchName: "feat/verdict-test", verdict: "changes_requested" }),
    });
    expect(changesRequested.status).toBe(200);
    expect(await changesRequested.json()).toMatchObject({
      ok: true,
      verdict: "changes_requested",
      kanbanTransitioned: false,
    });
  });
});
