import type { Page } from "@playwright/test";

const nowIso = new Date().toISOString();

const healthFixture = {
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
    probedAt: nowIso,
  },
  tunnel: { provider: "none", connected: false, publicUrl: null, lastCheckedAt: nowIso },
  discoveredAgentsCount: { value: 2, unit: "profiles", provenance: "measured", observedAt: nowIso },
  pendingApprovalsCount: { value: 0, unit: "approvals", provenance: "measured", observedAt: nowIso },
  activeRunsCount: { value: 0, unit: "runs", provenance: "measured", observedAt: nowIso },
  checkedAt: nowIso,
  // The mocked session is a workspace owner (it approves and administers in
  // other tests); the shell now fails closed when no principal is present.
  principal: { oid: "33333333-3333-3333-3333-333333333333", role: "owner" },
  dbIntegrity: { ok: true, issueCount: 0, checkedAt: nowIso },
  tokenUsage: {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    runsObserved: 0,
    provenance: "unavailable",
    observedAt: nowIso,
    note: "The Hermes gateway build does not report per-run token usage in run payloads.",
  },
};

const agentsFixture = [
  {
    slug: "chief-of-staff",
    displayName: "Chief of Staff",
    description: "Routes work across teams.",
    sectionId: "sec-ops",
    sectionName: "Personal Operations",
    model: "test-model",
    provider: "test",
    skills: ["planning"],
    status: "idle",
    isChiefOfStaff: true,
    activeRunCount: 0,
  },
  {
    slug: "docs-writer",
    displayName: "Documentation Writer",
    description: "Writes docs.",
    sectionId: "sec-eng",
    sectionName: "Engineering",
    model: "test-model",
    provider: "test",
    skills: [],
    status: "running",
    isChiefOfStaff: false,
    activeRunCount: 1,
  },
];

/**
 * Seed a fake MSAL v4 localStorage cache so silent Graph-token acquisition
 * hits the in-browser cache offline instead of failing with
 * GRAPH_TOKEN_UNAVAILABLE (client.request throws pre-fetch when MSAL returns
 * null in headless: no real account). Key/entity formats replicate
 * msal-browser 4.30.0 BrowserCacheManager.generateAccountKey /
 * generateCredentialKey and CacheKeys (schema v2). The fake secret never
 * leaves the browser: Playwright routes intercept every /api/v1 call.
 * One AccessToken entity per requested scope with target = that scope
 * (MSAL's createSearchScopes strips the OIDC defaults it adds to requests,
 * so single-scope targets match each single-scope cache lookup). Secrets
 * are JWT-shaped with fixture claims, as a real cached token would be.
 */
export async function seedGraphTokenCache(page: Page): Promise<void> {
  const clientId = "22222222-2222-2222-2222-222222222222";
  const tenantId = "11111111-1111-1111-1111-111111111111";
  const localAccountId = "33333333-3333-3333-3333-333333333333";
  const homeAccountId = `${localAccountId}.${tenantId}`;
  const environment = "login.microsoftonline.com";
  const username = "e2e.fixture@contoso.com";
  // GRAPH_SCOPES values from apps/web/src/api/client.ts + the app API scope
  // HermesAuthClient requests (api://<host>/<clientId>/access_as_user).
  const scopes = [
    "Sites.Selected",
    "Sites.Read.All",
    "Tasks.ReadWrite",
    "Calendars.Read",
    "Mail.ReadWrite",
    "TeamsActivity.Send",
    "User.Read.All",
    `api://127.0.0.1:4178/${clientId}/access_as_user`,
    // /app-config.json serves publicHost from HERMES365_PUBLIC_BASE_URL
    // (e2e.example.ts.net in playwright.config), which is the host the app
    // actually builds its app scope from — seed that variant too.
    `api://e2e.example.ts.net/${clientId}/access_as_user`,
  ];
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresOn = String(nowSec + 3600);
  const lastUpdatedAt = String(Date.now());
  const b64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const fakeJwt = (claims: Record<string, unknown>) =>
    `${b64url({ alg: "RS256", typ: "JWT", kid: "e2e-fixture" })}.${b64url(claims)}.e2efixturesignature`;
  const baseClaims = {
    oid: localAccountId,
    sub: localAccountId,
    tid: tenantId,
    iat: nowSec,
    nbf: nowSec,
    exp: nowSec + 3600,
    iss: `https://login.microsoftonline.com/${tenantId}/v2.0`,
    name: "E2E Fixture",
    preferred_username: username,
    upn: username,
    ver: "2.0",
  };
  const accountKey = ["msal.2", homeAccountId, environment, tenantId].join("|").toLowerCase();
  const account = {
    homeAccountId,
    environment,
    realm: tenantId,
    localAccountId,
    username,
    authorityType: "MSSTS",
    name: "E2E Fixture",
    tenantProfiles: [{ tenantId, localAccountId, name: "E2E Fixture", username, isHomeTenant: true }],
    lastModificationTime: new Date().toISOString(),
    lastUpdatedAt,
  };
  const entries: Record<string, string> = {};
  const accessTokenKeys: string[] = [];
  for (const scope of scopes) {
    const key = ["msal.2", homeAccountId, environment, "AccessToken", clientId, tenantId, scope, "", ""]
      .join("|")
      .toLowerCase();
    accessTokenKeys.push(key);
    entries[key] = JSON.stringify({
      homeAccountId,
      environment,
      credentialType: "AccessToken",
      clientId,
      secret: fakeJwt({
        ...baseClaims,
        scp: scope,
        aud: scope.startsWith("api://") ? clientId : "https://graph.microsoft.com",
        appid: clientId,
        uti: "e2e-fixture-uti",
      }),
      realm: tenantId,
      target: scope,
      cachedAt: String(nowSec),
      expiresOn,
      extendedExpiresOn: expiresOn,
      tokenType: "Bearer",
      lastUpdatedAt,
    });
  }
  entries["msal.2.account.keys"] = JSON.stringify([accountKey]);
  entries[accountKey] = JSON.stringify(account);
  entries[`msal.2.token.keys.${clientId}`] = JSON.stringify({
    idToken: [],
    accessToken: accessTokenKeys,
    refreshToken: [],
  });
  await page.addInitScript((items) => {
    for (const [key, value] of Object.entries(items)) {
      window.localStorage.setItem(key, value);
    }
  }, entries);
}

export async function mockApi(page: Page): Promise<void> {
  // Stateful approvals + sessions fixtures so decide/rename flows observe writes.
  const approvalsFixture = [
    {
      id: "appr-1",
      runId: "run-1",
      profileSlug: "chief-of-staff",
      actionType: "git_push",
      summary: "Push release tag",
      resourceTarget: "origin/main",
      riskLevel: "high",
      status: "pending",
      nonce: "fixture-nonce",
      payloadHash: "fixture-hash",
      requestedBy: "chief-of-staff",
      // Future expiry so the approve flow is usable (expired approvals
      // intentionally render without Approve/Deny; see ApprovalsView).
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      createdAt: nowIso,
      decidedAt: null,
      decidedByOid: null,
      decisionReason: null,
      projectId: null,
      forwardAttempts: 0,
      forwardingStatus: "pending",
    },
  ];
  const sessionsFixture = [{ id: "sess-1", title: "Fixture session", updated_at: nowIso }];
  // Stateful kanban task statuses so keyboard/drag move flows observe writes.
  const kanbanStatusByTask: Record<string, string> = {};
  // Stateful jobs fixture so edit/delete flows observe their own writes.
  const jobsFixture = [
    {
      id: "job-1",
      name: "Nightly fixture",
      schedule: "0 2 * * *",
      cron: "0 2 * * *",
      prompt: "Summarize overnight activity.",
      paused: false,
    },
  ];
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const fulfill = (body: unknown, status = 200, contentType = "application/json") =>
      route.fulfill({ status, contentType, body: JSON.stringify(body) });
    if (path === "/api/v1/events") {
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: "" });
    }
    if (path === "/api/v1/health") return fulfill(healthFixture);
    if (path === "/api/v1/agents") return fulfill({ agents: agentsFixture });
    if (path === "/api/v1/projects")
      return fulfill({
        projects: [
          {
            id: "proj-1",
            slug: "fixture",
            name: "Fixture Project",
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
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            id: "proj-2",
            slug: "fixture-two",
            name: "Second Project",
            description: "",
            status: "active",
            priority: "medium",
            hermesProjectSlug: null,
            hermesKanbanBoard: "board-two",
            teamsChannelId: null,
            teamsTeamId: null,
            localWorkspacePath: null,
            gitRepoPath: null,
            sharepointSiteId: null,
            plannerPlanId: null,
            approvalPolicy: "standard",
            chiefAgentSlug: "chief-of-staff",
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ],
      });
    const kanbanListMatch = path.match(/^\/api\/v1\/projects\/([^/]+)\/kanban$/);
    if (kanbanListMatch && route.request().method() === "GET") {
      const pid = decodeURIComponent(kanbanListMatch[1] ?? "");
      return fulfill({
        boardSlug: pid === "proj-2" ? "board-two" : "default",
        tasks: [
          {
            id: `task-${pid}`,
            title: `Fixture task for ${pid}`,
            status: kanbanStatusByTask[`task-${pid}`] ?? "todo",
            assignee: null,
            boardSlug: pid === "proj-2" ? "board-two" : "default",
          },
        ],
      });
    }
    const kanbanActionMatch = path.match(/^\/api\/v1\/projects\/([^/]+)\/kanban\/tasks\/([^/]+)\/([^/]+)$/);
    if (kanbanActionMatch && route.request().method() === "POST") {
      const taskId = decodeURIComponent(kanbanActionMatch[2] ?? "");
      const action = decodeURIComponent(kanbanActionMatch[3] ?? "");
      const statusByAction: Record<string, string> = {
        specify: "todo",
        schedule: "scheduled",
        promote: "ready",
        unblock: "ready",
        block: "blocked",
        reclaim: "ready",
        "request-review": "review",
        "reopen-review": "ready",
        complete: "done",
        "complete-force": "done",
      };
      const next = statusByAction[action];
      if (next) kanbanStatusByTask[taskId] = next;
      return fulfill({ ok: true });
    }
    if (path === "/api/v1/runs" && route.request().method() === "POST") {
      return fulfill({ runId: "run-brief-1", profileSlug: "chief-of-staff", status: "running" });
    }
    if (/^\/api\/v1\/runs\/[^/]+$/.test(path) && route.request().method() === "GET") {
      return fulfill({
        runId: "run-1",
        profileSlug: "chief-of-staff",
        status: "completed",
        sessionId: "sess-1",
        outputText: "Fixture run output",
        error: null,
        startedAt: nowIso,
        completedAt: nowIso,
        usage: { inputTokens: 120, outputTokens: 45, totalTokens: 165 },
      });
    }
    if (/^\/api\/v1\/runs\/[^/]+\/events$/.test(path)) {
      const frame = (evt: unknown) => `data: ${JSON.stringify(evt)}\n\n`;
      return route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body:
          frame({ type: "delta", runId: "run-brief-1", text: "Executive briefing: ", timestamp: nowIso }) +
          frame({
            type: "completed",
            runId: "run-brief-1",
            outputText: "Executive briefing synthesized from fixture facts.",
            timestamp: nowIso,
          }),
      });
    }
    if (path.endsWith("/kanban/stats")) return fulfill({ stats: { by_status: { todo: 2, done: 1 } } });
    if (path === "/api/v1/jobs") return fulfill({ profile: "chief-of-staff", jobs: jobsFixture });
    const jobMatch = path.match(/^\/api\/v1\/jobs\/([^/]+)$/);
    if (jobMatch) {
      const jobId = decodeURIComponent(jobMatch[1] ?? "");
      const existing = jobsFixture.find((j) => j.id === jobId);
      if (!existing) return fulfill({ error: "job not found" }, 404);
      const method = route.request().method();
      if (method === "GET") return fulfill(existing);
      if (method === "PATCH") {
        const body = (route.request().postDataJSON() ?? {}) as { name?: string; schedule?: string; prompt?: string };
        if (body.name) existing.name = body.name;
        if (body.schedule) {
          existing.schedule = body.schedule;
          existing.cron = body.schedule;
        }
        if (body.prompt) existing.prompt = body.prompt;
        return fulfill(existing);
      }
      if (method === "DELETE") {
        jobsFixture.splice(jobsFixture.indexOf(existing), 1);
        return fulfill({ ok: true });
      }
    }
    if (path === "/api/v1/system/backups") {
      return fulfill({
        backups: [{ file: "hermes365-2026-12-15T00-00-00-000Z.db", bytes: 143360, modifiedAt: nowIso }],
      });
    }
    if (/^\/api\/v1\/projects\/[^/]+\/decisions$/.test(path)) {
      return fulfill({
        decisions: [
          {
            id: "dec-1",
            title: "Ship on Fridays",
            rationale: "Fixture rationale for the weekly ship decision.",
            sourceUrl: null,
            createdAt: nowIso,
          },
        ],
      });
    }
    if (path === "/api/v1/skills") {
      return fulfill({
        skills: [
          {
            slug: "planning",
            name: "Planning",
            description: "Plan the work.",
            scope: "profile",
            category: "productivity",
            tags: ["plan"],
          },
        ],
      });
    }
    if (/^\/api\/v1\/agents\/[^/]+\/toolsets$/.test(path)) {
      return fulfill({
        data: [
          {
            name: "web",
            label: "Web tools",
            description: "Search the web.",
            enabled: true,
            configured: true,
            tools: ["search"],
          },
        ],
      });
    }
    if (/^\/api\/v1\/agents\/[^/]+\/memory$/.test(path) && route.request().method() === "GET") {
      return fulfill({
        files: [
          { name: "MEMORY.md", scope: "profile", sizeBytes: 128, updatedAt: nowIso, content: "# Fixture memory" },
        ],
      });
    }
    if (path === "/api/v1/artifacts") {
      return fulfill({
        artifacts: [
          {
            id: "art-1",
            name: "brief.md",
            scope: "profile",
            profileSlug: "chief-of-staff",
            extension: "md",
            sizeBytes: 64,
            updatedAt: nowIso,
            previewable: true,
          },
        ],
      });
    }
    if (path === "/api/v1/approvals") return fulfill({ approvals: approvalsFixture });
    const decideMatch = path.match(/^\/api\/v1\/approvals\/([^/]+)\/decide$/);
    if (decideMatch && route.request().method() === "POST") {
      const idx = approvalsFixture.findIndex((a) => a.id === decodeURIComponent(decideMatch[1] ?? ""));
      const [decided] = approvalsFixture.splice(Math.max(idx, 0), idx >= 0 ? 1 : 0);
      return fulfill({ ...decided, status: "approved" });
    }
    if (/^\/api\/v1\/agents\/[^/]+\/sessions$/.test(path)) {
      if (route.request().method() === "POST") {
        const body = (route.request().postDataJSON() ?? {}) as { title?: string };
        const created = {
          id: `sess-${sessionsFixture.length + 1}`,
          title: body.title ?? "New session",
          updated_at: nowIso,
        };
        sessionsFixture.push(created);
        return fulfill(created, 201);
      }
      return fulfill({ sessions: sessionsFixture });
    }
    if (path === "/api/v1/system/metrics") {
      return fulfill({
        checkedAt: nowIso,
        uptimeMs: 2 * 86400000 + 5 * 3600000,
        activeRuns: 1,
        pendingApprovals: approvalsFixture.length,
        pendingDeliveryIntents: 0,
        dbIntegrity: { ok: true, issueCount: 0, checkedAt: nowIso },
        tokenUsage: {
          inputTokens: 12000,
          outputTokens: 3400,
          totalTokens: 15400,
          runsObserved: 7,
          provenance: "measured",
          observedAt: nowIso,
        },
        backupCount: 2,
        scheduledBackupCount: 1,
        preRestoreSnapshotCount: 1,
        deadLetteredApprovals: 0,
        alerts: [],
        kanbanWatchesAlive: 1,
        kanbanWatcherFailingBoards: [],
      });
    }
    if (path === "/api/v1/m365/planner/plans") {
      return fulfill({ plans: [{ id: "plan-1", title: "Product Launch" }] });
    }
    if (/^\/api\/v1\/m365\/planner\/plans\/[^/]+\/buckets$/.test(path)) {
      return fulfill({ buckets: [{ id: "bucket-1", name: "Milestones" }] });
    }
    if (path === "/api/v1/m365/sharepoint/sites") {
      return fulfill({
        sites: [{ id: "site-1", displayName: "Contoso Intranet", webUrl: "https://contoso.sharepoint.com" }],
      });
    }
    if (path === "/api/v1/m365/calendar/upcoming") return fulfill({ events: [] });
    if (/^\/api\/v1\/projects\/[^/]+\/sharepoint$/.test(path) && route.request().method() === "GET") {
      if (url.searchParams.get("folder") === "fld-1") {
        return fulfill({
          items: [
            {
              id: "doc-2",
              name: "Board minutes.md",
              webUrl: "https://contoso.sharepoint.com/doc2",
              lastModifiedDateTime: nowIso,
            },
          ],
          truncated: false,
        });
      }
      return fulfill({
        items: [
          { id: "fld-1", name: "Reports", isFolder: true },
          {
            id: "doc-1",
            name: "Quarterly plan.docx",
            webUrl: "https://contoso.sharepoint.com/doc1",
            lastModifiedDateTime: nowIso,
          },
          { id: "fld-2", name: "Archive", isFolder: true },
        ],
        truncated: false,
      });
    }
    if (/^\/api\/v1\/runs\/[^/]+$/.test(path) && route.request().method() === "GET") {
      return fulfill({
        id: "run-1",
        status: "completed",
        outputText: "Fixture run output",
        profileSlug: "chief-of-staff",
        session_id: "sess-1",
        startedAt: nowIso,
        completedAt: nowIso,
        usage: { inputTokens: 120, outputTokens: 45, totalTokens: 165 },
      });
    }
    if (/^\/api\/v1\/projects\/[^/]+\/kanban\/tasks\/[^/]+$/.test(path) && route.request().method() === "GET") {
      return fulfill({ output: "Fixture task\nStatus: todo\nAssignee: chief-of-staff\nBody: fixture body" });
    }
    if (/^\/api\/v1\/projects\/[^/]+\/(planner\/push|outlook\/draft)$/.test(path)) {
      return fulfill({ ok: true });
    }
    if (/^\/api\/v1\/projects\/[^/]+\/sharepoint\/items\/[^/]+$/.test(path)) {
      return fulfill({ content: "# Fixture document\n\nUntrusted fixture body text for read-back." });
    }
    if (path === "/api/v1/m365/teams/activity-notification") {
      return fulfill({ ok: true }, 202);
    }
    if (/^\/api\/v1\/projects\/[^/]+\/kanban\/tasks\/[^/]+$/.test(path) && route.request().method() === "PATCH") {
      return fulfill({ ok: true });
    }
    if (/^\/api\/v1\/agents\/[^/]+\/sessions\/search$/.test(path)) {
      return fulfill({ hits: [], scanned: sessionsFixture.length, failures: 0, truncated: false });
    }
    const sessionMatch = path.match(/^\/api\/v1\/agents\/[^/]+\/sessions\/([^/]+)(?:\/(messages|model))?$/);
    if (sessionMatch) {
      const session = sessionsFixture.find((s) => s.id === decodeURIComponent(sessionMatch[1] ?? ""));
      if (!session) return fulfill({ error: "session not found" }, 404);
      const sub = sessionMatch[2];
      if (route.request().method() === "PATCH" && !sub) {
        const body = (route.request().postDataJSON() ?? {}) as { title?: string };
        if (body.title) session.title = body.title;
        return fulfill(session);
      }
      if (sub === "messages") return fulfill({ messages: [] });
      if (sub === "model") return fulfill({ ok: true });
      return fulfill(session);
    }
    if (path === "/api/v1/runs/active") {
      return fulfill({
        runs: [
          { runId: "run-1", profileSlug: "chief-of-staff", projectId: null, status: "running", startedAt: nowIso },
        ],
      });
    }
    if (/^\/api\/v1\/projects\/[^/]+\/worktrees$/.test(path) && route.request().method() === "POST") {
      return fulfill(
        { ok: true, destPath: "/tmp/hermes365-fixture-repo/.worktrees/h365-fixture", output: "worktree created" },
        201,
      );
    }
    if (/^\/api\/v1\/projects\/[^/]+\/worktrees$/.test(path)) {
      return fulfill({
        worktrees: [{ path: "/tmp/hermes365-fixture-worktree", branch: "h365/fixture-deliverables" }],
      });
    }
    if (/^\/api\/v1\/projects\/[^/]+$/.test(path) && route.request().method() === "PATCH") {
      let patchBody: Record<string, unknown> = {};
      try {
        patchBody = (route.request().postDataJSON() as Record<string, unknown>) ?? {};
      } catch {
        patchBody = {};
      }
      return fulfill({
        project: {
          id: "proj-1",
          slug: "fixture-project",
          name: "Fixture Project",
          status: "active",
          chiefAgentSlug: "chief-of-staff",
          updatedAt: nowIso,
          ...patchBody,
        },
      });
    }
    if (/^\/api\/v1\/projects\/[^/]+\/worktrees\/diff/.test(path)) {
      return fulfill({
        tree: "/tmp/hermes365-fixture-worktree",
        status: " M src/file.ts",
        stat: "src/file.ts | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)",
        diff: "diff --git a/src/file.ts b/src/file.ts\n--- a/src/file.ts\n+++ b/src/file.ts\n@@ -1 +1 @@\n-old\n+new\n",
        truncated: false,
      });
    }
    if (/^\/api\/v1\/projects\/[^/]+\/discussions$/.test(path) && route.request().method() === "GET") {
      return fulfill({ discussions: [] });
    }
    if (/^\/api\/v1\/projects\/[^/]+\/discussions$/.test(path) && route.request().method() === "POST") {
      const turn = {
        round: 1,
        profileSlug: "chief-of-staff",
        text: "Fixture discussion turn from the chief of staff.",
        runId: "run-fixture-discussion",
        timestamp: nowIso,
      };
      const result = {
        discussionId: "disc-fixture-1",
        topic: "Fixture topic",
        participants: ["chief-of-staff"],
        turns: [turn],
        synthesis: "Executive Synthesis: fixture synthesis text.",
      };
      const frames = [
        `event: turn\ndata: ${JSON.stringify({ turn })}\n\n`,
        `event: completed\ndata: ${JSON.stringify({ result })}\n\n`,
      ].join("");
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: frames });
    }
    if (/^\/api\/v1\/projects\/[^/]+\/kanban\/boards$/.test(path)) {
      return fulfill({ boards: [{ slug: "default", name: "Default board", projectId: null, current: true }] });
    }
    if (path === "/api/v1/audit") {
      return fulfill({
        events: [
          {
            id: "evt-1",
            correlationId: "corr-12345678",
            actorOid: "oid-fixture",
            action: "approval.approved",
            target: "origin/main",
            outcome: "allowed",
            createdAt: nowIso,
          },
        ],
      });
    }
    return fulfill({ error: `Unmocked E2E route: ${path}` }, 404);
  });
}
