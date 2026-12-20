import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EntraAgentIdentityClient, inspectAgentIdentityClaims } from "@hermes365/auth";
import {
  GraphApiError,
  MicrosoftGraphClient,
  WorkIQApiError,
  WorkIQClient,
  WorkIQTokenUnavailableError,
} from "@hermes365/microsoft-graph";
import {
  BotFrameworkProactiveSender,
  TeamsStreamSession,
  buildApprovalCard,
  buildCodeDiffCard,
  buildUnfurledEntityCard,
  extractInlineCitations,
} from "@hermes365/teams-adapter";
import { buildOpenApiDocument } from "@hermes365/contracts";

describe("Work IQ Client (MCP, REST, A2A)", () => {
  it("supports MCP ask/retrieve/fetch/schema, enforces mutation confirmation, REST chat, and A2A delegation", async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : undefined;
      calls.push({ url, method, body });

      if (url.endsWith("/mcp")) {
        const rpc = JSON.parse(body ?? "{}") as { id: number; method: string; params?: { name?: string } };
        if (rpc.method === "tools/list") {
          return new Response(
            JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { tools: [{ name: "ask" }, { name: "retrieve" }] } }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: { content: [{ type: "text", text: `WorkIQ result for ${rpc.params?.name}` }] },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/rest/conversations")) {
        return new Response(JSON.stringify({ id: "conv-1", status: "active" }), { status: 201 });
      }
      if (url.endsWith("/rest/conversations/conv-1/chat")) {
        return new Response(
          JSON.stringify({
            messages: [
              {
                text: "Q4 budget approved.",
                attributions: [
                  { providerDisplayName: "Budget.docx", seeMoreWebUrl: "https://contoso.sharepoint.com/budget" },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/.well-known/agent-card.json")) {
        return new Response(
          JSON.stringify({
            name: "Work IQ",
            description: "Enterprise intelligence",
            url: "https://workiq.svc.cloud.microsoft/a2a",
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/a2a/")) {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              id: "task-1",
              status: { state: "completed" },
              artifacts: [{ parts: [{ type: "text", text: "Delegated answer" }] }],
            },
          }),
          { status: 200 },
        );
      }
      return new Response("unauthorized", { status: 401 });
    };

    const client = new WorkIQClient({ accessToken: "workiq-token", fetchImpl: mockFetch });

    const tools = await client.listMcpTools();
    expect(tools.map((t) => t.name)).toContain("ask");

    const asked = await client.ask("What changed this week?");
    expect(asked.untrustedFramedText).toContain("[UNTRUSTED_EXTERNAL_DATA");
    expect(asked.untrustedFramedText).toContain("WorkIQ result for ask");

    const retrieved = await client.retrieve("architecture decisions", { maxResults: 5 });
    expect(retrieved.tool).toBe("retrieve");

    // Mutation without confirmed: true must fail closed with 428
    await expect(client.callMcpTool("do_action", { path: "/me/sendMail" })).rejects.toThrow(WorkIQApiError);
    const confirmedMutation = await client.callMcpTool("do_action", { path: "/me/sendMail" }, { confirmed: true });
    expect(confirmedMutation.tool).toBe("do_action");

    const conv = await client.createConversation();
    expect(conv.id).toBe("conv-1");
    const chat = await client.chat(conv.id, { message: "Status?" });
    expect(chat.replyText).toBe("Q4 budget approved.");
    expect(chat.citations).toHaveLength(1);
    expect(chat.untrustedFramedReply).toContain("[UNTRUSTED_EXTERNAL_DATA");

    const card = await client.discoverAgentCard();
    expect(card.name).toBe("Work IQ");
    const delegated = await client.delegateA2ATask({ taskId: "task-1", prompt: "Analyze risks" });
    expect(delegated.outputText).toBe("Delegated answer");
    expect(delegated.untrustedFramedOutput).toContain("[UNTRUSTED_EXTERNAL_DATA");

    expect(() => new WorkIQClient({ accessToken: "   " })).toThrow(WorkIQTokenUnavailableError);
  });
});

describe("Extended Microsoft Graph Productivity & Copilot APIs", () => {
  it("supports Search, Mail inbox/reply-draft, Calendar findMeetingTimes, To Do, Presence, Transcripts, Copilot Retrieval, Batch & Delta", async () => {
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/search/query") && method === "POST") {
        return new Response(
          JSON.stringify({
            value: [
              {
                hitsContainers: [
                  {
                    total: 1,
                    moreResultsAvailable: false,
                    hits: [
                      {
                        hitId: "h1",
                        rank: 1,
                        summary: "Spec",
                        resource: { name: "DESIGN.md", webUrl: "https://contoso.sharepoint.com/design" },
                      },
                    ],
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/me/mailFolders/inbox/messages")) {
        return new Response(
          JSON.stringify({
            value: [
              {
                id: "m1",
                conversationId: "c1",
                subject: "Hello",
                from: { emailAddress: { address: "a@b.com" } },
                receivedDateTime: "2026-12-20T00:00:00Z",
                isRead: false,
                bodyPreview: "Hi",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/me/messages/m1/createReply") && method === "POST") {
        return new Response(JSON.stringify({ id: "reply-draft-1", webLink: "https://outlook.office.com/r1" }), {
          status: 201,
        });
      }
      if (url.endsWith("/me/findMeetingTimes") && method === "POST") {
        return new Response(
          JSON.stringify({
            meetingTimeSuggestions: [
              {
                confidence: 100,
                meetingTimeSlot: {
                  start: { dateTime: "2026-12-21T10:00:00Z" },
                  end: { dateTime: "2026-12-21T10:30:00Z" },
                },
                attendeeAvailability: [],
                suggestionReason: "All free",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/me/todo/lists")) {
        return new Response(
          JSON.stringify({
            value: [{ id: "tl-1", displayName: "Tasks", isOwner: true, wellknownListName: "defaultList" }],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/me/presence")) {
        return new Response(JSON.stringify({ id: "u1", availability: "Available", activity: "Available" }), {
          status: 200,
        });
      }
      if (url.includes("/onlineMeetings/mtg-1/transcripts/tr-1/content")) {
        return new Response("WEBVTT\n00:00:01.000 --> 00:00:03.000\nAction item: ship Work IQ.", { status: 200 });
      }
      if (url.endsWith("/copilot/retrieval") && method === "POST") {
        return new Response(
          JSON.stringify({
            retrievalHits: [
              {
                webUrl: "https://contoso.sharepoint.com/spec",
                resourceType: "sharePoint",
                extracts: [{ text: "Key architecture constraint", relevanceScore: 0.94 }],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/$batch") && method === "POST") {
        return new Response(JSON.stringify({ responses: [{ id: "1", status: 200, body: { ok: true } }] }), {
          status: 200,
        });
      }
      if (url.includes("/delta")) {
        return new Response(
          JSON.stringify({
            value: [{ id: "chg-1" }],
            "@odata.deltaLink": "https://graph.microsoft.com/v1.0/me/messages/delta?$deltatoken=abc",
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const client = new MicrosoftGraphClient({
      accessToken: "graph-token",
      allowedSiteIds: ["site-1"],
      fetchImpl: mockFetch,
    });

    const search = await client.searchM365({ query: "DESIGN" });
    expect(search.total).toBe(1);
    expect(search.hits[0]?.untrustedFramedContent).toContain("[UNTRUSTED_EXTERNAL_DATA");

    const inbox = await client.listInboxMessages({ top: 5 });
    expect(inbox.items).toHaveLength(1);
    const reply = await client.createReplyDraft("m1", "Thanks!");
    expect(reply.status).toBe("draft_only_requires_approval_to_send");

    const slots = await client.findMeetingTimes({ attendees: ["a@b.com"], durationMinutes: 30 });
    expect(slots[0]?.confidence).toBe(100);

    const lists = await client.listTodoLists();
    expect(lists[0]?.id).toBe("tl-1");

    const presence = await client.getUserPresence();
    expect(presence.availability).toBe("Available");

    const transcript = await client.readMeetingTranscriptAsUntrustedData("mtg-1", "tr-1");
    expect(transcript).toContain("[UNTRUSTED_EXTERNAL_DATA");
    expect(transcript).toContain("ship Work IQ");

    const retrieval = await client.copilotRetrieval({ queryString: "constraints", dataSource: "sharePoint" });
    expect(retrieval[0]?.extracts[0]?.text).toContain("Key architecture constraint");

    const batchRes = await client.batch([{ id: "1", method: "GET", url: "/me/presence" }]);
    expect(batchRes[0]?.status).toBe(200);

    // >20 batch items rejected
    await expect(
      client.batch(Array.from({ length: 21 }, (_, i) => ({ id: String(i), method: "GET", url: "/me" }))),
    ).rejects.toThrow(GraphApiError);

    const delta = await client.fetchDelta("/me/messages/delta");
    expect(delta.deltaLink).toContain("deltatoken=abc");
  });
});

describe("Teams Bot Streaming, Universal Actions, Loop Cards & Manifest v1.25", () => {
  it("streams informative -> streaming -> final with AI label, citations, and feedback loop", async () => {
    const sentPayloads: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/oauth2/v2.0/token")) {
        return new Response(JSON.stringify({ access_token: "bot-token", expires_in: 3600 }), { status: 200 });
      }
      sentPayloads.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(JSON.stringify({ id: "stream-123" }), { status: 201 });
    };

    const sender = new BotFrameworkProactiveSender({
      botAppId: "app",
      botAppPassword: "secret",
      botTenantId: "tenant",
      fetchImpl: mockFetch,
    });
    const session = new TeamsStreamSession(
      sender,
      { conversationId: "conv-1", serviceUrl: "https://smba.trafficmanager.net/amer/" },
      { minFlushIntervalMs: 0 },
    );

    await session.sendInformative("Searching repo...");
    await session.sendDelta("Partial answer...");
    const ok = await session.finalize({
      text: "Done. See [Spec](https://contoso.sharepoint.com/spec).",
      aiGenerated: true,
      feedbackLoopEnabled: true,
    });

    expect(ok).toBe(true);
    expect(sentPayloads).toHaveLength(3);
    expect(sentPayloads[0]?.type).toBe("typing");
    expect(sentPayloads[2]?.type).toBe("message");
    expect((sentPayloads[2]?.channelData as Record<string, unknown>)?.feedbackLoopEnabled).toBe(true);

    const citations = extractInlineCitations("See [Spec](https://contoso.sharepoint.com/spec).");
    expect(citations).toHaveLength(1);
    expect(citations[0]?.title).toBe("Spec");
  });

  it("builds Universal Action approval cards, Loop-ready unfurl cards, CodeBlock cards, and valid v1.25 manifest", () => {
    const card = buildApprovalCard({
      approval: {
        id: "ap-1",
        runId: "r-1",
        profileSlug: "cos",
        projectId: null,
        actionType: "git_push",
        summary: "Push branch",
        resourceTarget: "origin/feat",
        riskLevel: "high",
        status: "pending",
        payloadHash: "h",
        nonce: "n".repeat(32),
        requestedBy: "cos",
        decidedByOid: null,
        decisionReason: null,
        createdAt: "2026-12-20T00:00:00Z",
        expiresAt: "2026-12-21T00:00:00Z",
        decidedAt: null,
        gatewayRequestId: null,
        gatewayChoices: ["once", "session"],
        executionGeneration: null,
        decisionChoice: null,
        command: null,
        description: null,
        forwardingStatus: "forwarded",
        forwardedAt: null,
        forwardAttempts: 0,
        nextForwardAt: null,
      },
      useUniversalActions: true,
      refreshUserIds: ["owner-1"],
    });
    expect(card.actions?.[0]?.type).toBe("Action.Execute");
    expect(card.refresh).toBeTruthy();

    const unfurled = buildUnfurledEntityCard({
      kind: "Project",
      title: "Hermes 365",
      subtitle: "active",
      description: "Workspace",
      webUrl: "https://hermes.ts.net/app/projects/hermes",
    });
    expect(unfurled.metadata?.webUrl).toBe("https://hermes.ts.net/app/projects/hermes");

    const codeCard = buildCodeDiffCard({ title: "Diff", codeSnippet: "+console.log('hi');", language: "TypeScript" });
    expect(codeCard.body[1]?.type).toBe("CodeBlock");

    const manifest = JSON.parse(readFileSync("apps/teams/manifest.template.json", "utf8")) as Record<string, unknown>;
    expect(manifest.manifestVersion).toBe("1.25");
    const ce = (manifest.composeExtensions as Array<Record<string, unknown>>)[0];
    expect(ce).toBeDefined();
    expect(Array.isArray(ce?.messageHandlers)).toBe(true);
    const cmds = (ce?.commands as Array<{ id: string }> | undefined) ?? [];
    expect(cmds.some((c) => c.id === "searchHermes")).toBe(true);

    const openapi = buildOpenApiDocument() as { paths: Record<string, unknown> };
    expect(openapi.paths["/api/v1/workiq/ask"]).toBeDefined();
    expect(openapi.paths["/api/v1/m365/search"]).toBeDefined();
    expect(openapi.paths["/api/graph-webhooks"]).toBeDefined();
  });
});

describe("Microsoft Entra Agent ID Client", () => {
  it("reports honest status, acquires fmi_path autonomous tokens, performs OBO exchange, and decodes claims", async () => {
    const unconfigured = new EntraAgentIdentityClient({
      tenantId: "t1",
      blueprintId: "",
      agentIdentityId: "",
    });
    expect(unconfigured.getStatus().configured).toBe(false);
    expect(unconfigured.getStatus().mode).toBe("unconfigured");

    const bodies: string[] = [];
    const client = new EntraAgentIdentityClient({
      tenantId: "t1",
      blueprintId: "bp-1",
      agentIdentityId: "ag-1",
      clientSecret: "sec-1",
      fetchImpl: async (_url, init) => {
        bodies.push(String(init?.body ?? ""));
        return new Response(
          JSON.stringify({
            access_token:
              "hdr." +
              Buffer.from(JSON.stringify({ sub: "ag-1", act: { sub: "bp-1" } })).toString("base64url") +
              ".sig",
            expires_in: 3600,
          }),
          { status: 200 },
        );
      },
    });

    expect(client.getStatus().mode).toBe("client_secret");
    const autoToken = await client.acquireAutonomousToken();
    expect(bodies[0]).toContain("fmi_path=ag-1");

    const oboToken = await client.acquireOnBehalfOfToken("user.jwt.token", "https://graph.microsoft.com/Mail.Read");
    expect(bodies[1]).toContain("requested_token_use=on_behalf_of");
    expect(oboToken).toBeTruthy();

    const claims = inspectAgentIdentityClaims(autoToken);
    expect(claims.sub).toBe("ag-1");
    expect(claims.act).toEqual({ sub: "bp-1" });
  });
});
