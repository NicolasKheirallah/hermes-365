import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { AllowlistPolicy, EntraJwtVerifier } from "@hermes365/auth";
import { HermesGatewayClient } from "@hermes365/hermes-client";
import { Hermes365Store } from "@hermes365/persistence";
import { HermesCliBridge } from "@hermes365/project-management";
import { createIntegrationApp } from "../services/integration/src/app.js";
import { ConfiguredTunnelProvider } from "../services/integration/src/tunnel.js";
import { ApiError, Hermes365ApiClient } from "../apps/web/src/api/client.js";

/**
 * Real-API contract tests: the actual web client (Hermes365ApiClient) driven
 * against the real integration service app over HTTP, with only the Hermes
 * gateway and CLI bridge faked. This covers the browser↔service seam that
 * mocked-route Playwright fixtures cannot: client parsing, SSE-free request
 * shapes, and server-side session search against gateway-shaped payloads.
 */

const tenantId = "11111111-1111-1111-1111-111111111111";
const clientId = "22222222-2222-2222-2222-222222222222";
const ownerOid = "33333333-3333-3333-3333-333333333333";

const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

async function buildContractHarness() {
  const mockHermes = http.createServer((req, res) => {
    const url = req.url ?? "";
    const json = (code: number, body: unknown) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.includes("/v1/capabilities")) return json(200, { runs: true, profile_multiplexing: true, jobs: true });
    if (url.includes("/health/detailed")) return json(200, { status: "ok", version: "0.23.1" });
    if (url.includes("/api/sessions/s3/messages")) return json(500, { error: "boom" });
    if (url.includes("/api/sessions/s2/messages"))
      return json(200, { messages: [{ role: "user", content: "hello needle world" }] });
    if (url.includes("/api/sessions/s1/messages"))
      return json(200, { messages: [{ role: "user", content: "nothing here" }] });
    if ((url.split("?")[0] ?? "").endsWith("/api/sessions")) {
      return json(200, {
        sessions: [
          { id: "s1", title: "Alpha" },
          { id: "s2", title: "Beta" },
          { id: "s3", title: "Gamma" },
        ],
      });
    }
    return json(404, { error: "unmocked gateway route" });
  });
  await new Promise<void>((r) => mockHermes.listen(0, "127.0.0.1", r));
  const mockUrl = `http://127.0.0.1:${(mockHermes.address() as AddressInfo).port}`;

  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  jwk.kid = "contract-test-1";
  const ownerToken = await new SignJWT({ oid: ownerOid, tid: tenantId, name: "Tester" })
    .setProtectedHeader({ alg: "RS256", kid: "contract-test-1" })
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
  const cliBridge = new HermesCliBridge({
    runner: async (_bin, args) =>
      args.includes("--json") && args.includes("list")
        ? {
            stdout: JSON.stringify([
              {
                id: "t_1",
                title: "Contract task",
                status: "todo",
                assignee: "builder",
                body: "Body text",
                priority: 5,
              },
            ]),
            stderr: "",
          }
        : { stdout: "ok", stderr: "" },
  });

  const { app, diagApp } = createIntegrationApp({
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
    id: "proj-contract",
    slug: "contract-proj",
    name: "Contract Proj",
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

  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const client = new Hermes365ApiClient(async () => ownerToken, base);
  return { client, store };
}

describe("real-API contract (web client ↔ integration service)", () => {
  it("parses health, sessions, kanban JSON, and server-side content search", async () => {
    const { client } = await buildContractHarness();

    const health = await client.getHealth();
    expect(typeof health.serviceVersion).toBe("string");
    expect(["healthy", "degraded", "offline"]).toContain(health.status);

    const sessions = await client.listSessions("chief-of-staff");
    expect(sessions).toHaveLength(3);

    const search = await client.searchSessionContent("chief-of-staff", "needle");
    expect(search.scanned).toBe(3);
    expect(search.failures).toBe(1);
    expect(search.truncated).toBe(false);
    expect(search.hits).toHaveLength(1);
    expect(search.hits[0]?.sessionId).toBe("s2");
    expect(search.hits[0]?.snippet).toContain("needle");

    const board = await client.getProjectKanban("proj-contract");
    expect(board.boardSlug).toBe("default");
    expect(board.tasks).toHaveLength(1);
    expect(board.tasks[0]).toMatchObject({ id: "t_1", title: "Contract task", body: "Body text", priority: 5 });
  });

  it("fails Graph calls client-side with a coded error when no Graph token provider is wired", async () => {
    const { client } = await buildContractHarness();
    await expect(client.listUpcomingCalendar()).rejects.toMatchObject({
      code: "GRAPH_TOKEN_UNAVAILABLE",
    });
    await expect(client.listUpcomingCalendar()).rejects.toBeInstanceOf(ApiError);
  });
});
