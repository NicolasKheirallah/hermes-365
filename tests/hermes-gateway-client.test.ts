import { describe, expect, it } from "vitest";
import { extractUsage, HermesApiError, HermesGatewayClient } from "@hermes365/hermes-client";

type RecordedCall = { url: string; method: string; body: unknown; headers: Record<string, string> };

function makeClient(handler: (url: string) => Record<string, unknown>) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const rawHeaders = init?.headers as unknown;
    const headers: Record<string, string> = {};
    if (rawHeaders instanceof Headers)
      rawHeaders.forEach((v, k) => {
        headers[k] = v;
      });
    else Object.assign(headers, (rawHeaders as Record<string, string> | undefined) ?? {});
    calls.push({ url, method: (init?.method ?? "GET").toUpperCase(), body: init?.body ?? null, headers });
    return new Response(JSON.stringify(handler(url)), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  const client = new HermesGatewayClient({
    baseUrl: "http://127.0.0.1:8642",
    apiServerKey: "test-key-at-least-16ch",
    fetchImpl,
    cliProbe: async () => false,
  });
  return { client, calls };
}

describe("extractUsage model attribution", () => {
  it("picks the model from nested usage or top-level payload, trims and caps it", () => {
    expect(extractUsage({ usage: { input_tokens: 10, model: "  deepseek-v4  " } })?.model).toBe("deepseek-v4");
    expect(extractUsage({ inputTokens: 5, model_name: "m-top" })?.model).toBe("m-top");
    expect(extractUsage({ usage: { input_tokens: 1 }, model: "m-fallback" })?.model).toBe("m-fallback");
    expect(extractUsage({ usage: { input_tokens: 1, model: "   " } })?.model).toBeUndefined();
    expect(extractUsage({ usage: { input_tokens: 1 } })?.model).toBeUndefined();
    expect(extractUsage({ usage: { input_tokens: 1, model: "x".repeat(200) } })?.model).toHaveLength(128);
  });
});

describe("HermesGatewayClient canonical-authority run statuses", () => {
  it("getRun maps unknown and carries admission identity for resolution", async () => {
    const { client } = makeClient(() => ({
      run_id: "run-1",
      status: "unknown",
      admission_id: "adm-42",
      execution_generation: 7,
      session_id: "sess-1",
    }));
    const status = await client.getRun("chief-of-staff", "run-1");
    expect(status.status).toBe("unknown");
    expect(status.admissionId).toBe("adm-42");
    expect(status.executionGeneration).toBe(7);
  });

  it("getRun maps waiting_for_approval and interrupted onto the contract vocabulary", async () => {
    const waiting = makeClient(() => ({ run_id: "r", status: "waiting_for_approval" }));
    expect((await waiting.client.getRun("p", "r")).status).toBe("awaiting_approval");

    const interrupted = makeClient(() => ({ run_id: "r", status: "interrupted", error: "restarted" }));
    expect((await interrupted.client.getRun("p", "r")).status).toBe("cancelled");
  });

  it("resolveUnknownRun posts exactly {admission_id, execution_generation}", async () => {
    const { client, calls } = makeClient(() => ({ run_id: "run-1", outcome: "interrupted" }));
    const receipt = await client.resolveUnknownRun("chief-of-staff", "run-1", "adm-42", 7);
    expect(receipt.outcome).toBe("interrupted");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://127.0.0.1:8642/p/chief-of-staff/v1/runs/run-1/resolve-unknown");
    expect(calls[0]?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.body))).toEqual({ admission_id: "adm-42", execution_generation: 7 });
  });

  it("streamRunEvents maps interim commentary, subagent lifecycle, tool.failed, and run.interrupted", async () => {
    const sse = [
      `event: message.interim\ndata: {"event":"message.interim","text":"working on it","already_streamed":false}`,
      // already_streamed duplicate must be dropped, not double-appended
      `event: message.interim\ndata: {"event":"message.interim","text":"working on it","already_streamed":true}`,
      `event: subagent.start\ndata: {"event":"subagent.start","goal":"research providers"}`,
      `event: subagent.complete\ndata: {"event":"subagent.complete","status":"failed","summary":"child timed out"}`,
      `event: tool.failed\ndata: {"event":"tool.failed","tool":"terminal","preview":"exit 1"}`,
      `event: run.interrupted\ndata: {"event":"run.interrupted"}`,
    ].join("\n\n");
    const fetchImpl = (async () =>
      new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } })) as typeof fetch;
    const client = new HermesGatewayClient({
      baseUrl: "http://127.0.0.1:8642",
      apiServerKey: "test-key-at-least-16ch",
      fetchImpl,
      cliProbe: async () => false,
    });

    const events = [];
    for await (const evt of client.streamRunEvents("chief-of-staff", "run-1")) {
      events.push(evt);
    }
    expect(events.map((e) => e.type)).toEqual(["delta", "tool_call", "tool_result", "tool_result", "cancelled"]);
    expect(events[0]).toMatchObject({ type: "delta", text: "working on it" });
    expect(events[1]).toMatchObject({ type: "tool_call", toolName: "subagent", summary: "research providers" });
    expect(events[2]).toMatchObject({
      type: "tool_result",
      toolName: "subagent",
      ok: false,
      summary: "child timed out",
    });
    expect(events[3]).toMatchObject({ type: "tool_result", toolName: "terminal", ok: false });
    expect(events[4]).toMatchObject({ type: "cancelled" });
  });

  it("inviteRoomMember posts the room authority identity to the invitations endpoint", async () => {
    const { client, calls } = makeClient(() => ({ object: "hermes.room_member.invitation", grant: "g-1" }));
    const res = await client.inviteRoomMember("chief-of-staff", {
      roomId: "room-1",
      homeInstallId: "home-1",
      authorityGatewayId: "gw-1",
      authorityEpoch: 3,
      memberId: "docs-writer",
    });
    expect(res).toMatchObject({ grant: "g-1" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://127.0.0.1:8642/p/chief-of-staff/v1/room-members/invitations");
    expect(calls[0]?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.body))).toEqual({
      room_id: "room-1",
      home_install_id: "home-1",
      authority_gateway_id: "gw-1",
      authority_epoch: 3,
      member_id: "docs-writer",
    });
  });

  it("getRoomCapabilities requires a HermesRoom grant (gateway rejects Bearer there)", async () => {
    const { client, calls } = makeClient(() => ({ object: "hermes.room_member.capabilities" }));
    await expect(client.getRoomCapabilities("chief-of-staff", "")).rejects.toMatchObject({ statusCode: 400 });
    const res = await client.getRoomCapabilities("chief-of-staff", "grant-token-1");
    expect(res).toMatchObject({ object: "hermes.room_member.capabilities" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://127.0.0.1:8642/p/chief-of-staff/v1/room-members/capabilities");
    expect(calls[0]?.method).toBe("GET");
  });

  it("probeCapabilities advertises runUnknownResolution from features.run_unknown_resolution", async () => {
    const { client } = makeClient((url) => {
      if (url.endsWith("/health/detailed")) return { status: "ok" };
      if (url.endsWith("/v1/capabilities")) return { features: { run_unknown_resolution: true, run_submission: true } };
      return {};
    });
    const caps = await client.probeCapabilities();
    expect(caps.runUnknownResolution).toBe(true);
    expect(caps.runsApi).toBe(true);
  });
});

describe("HermesGatewayClient approval/clarify wire shapes (v0.23.1 gateway)", () => {
  function sseClient(sse: string, capturedHeaders?: Array<Record<string, string>>) {
    const fetchImpl = (async (_input: unknown, init?: RequestInit) => {
      const rawHeaders = init?.headers as unknown;
      const captured: Record<string, string> = {};
      if (rawHeaders instanceof Headers)
        rawHeaders.forEach((v, k) => {
          captured[k] = v;
        });
      else Object.assign(captured, (rawHeaders as Record<string, string> | undefined) ?? {});
      capturedHeaders?.push(captured);
      return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }) as typeof fetch;
    return new HermesGatewayClient({
      baseUrl: "http://127.0.0.1:8642",
      apiServerKey: "test-key-at-least-16ch",
      fetchImpl,
      cliProbe: async () => false,
    });
  }

  async function collect(client: HermesGatewayClient, opts?: { lastSeq?: number }) {
    const events = [];
    for await (const evt of client.streamRunEvents("chief-of-staff", "run-1", undefined, opts)) events.push(evt);
    return events;
  }

  it("parses the live approval.request frame (request_id, choices, generation, seq)", async () => {
    const payload = {
      event: "approval.request",
      run_id: "run-1",
      timestamp: 1700000000,
      request_id: "req-abc",
      execution_generation: 4,
      command: "rm -rf build",
      description: "Recursive delete",
      pattern_key: "rm -rf",
      choices: ["once", "session", "always", "deny"],
      seq: 12,
    };
    const sse = `id: 12\nevent: approval.request\ndata: ${JSON.stringify(payload)}\n\n`;
    const events = await collect(sseClient(sse));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "approval_required",
      approvalId: "req-abc",
      requestId: "req-abc",
      executionGeneration: 4,
      choices: ["once", "session", "always", "deny"],
      summary: "Recursive delete",
      seq: 12,
    });
  });

  it("parses clarify.request, reasoning.available and replay.truncated", async () => {
    const frames = [
      `id: 3\nevent: clarify.request\ndata: {"event":"clarify.request","run_id":"run-1","timestamp":1,"prompt_id":"clar-1","execution_generation":2,"question":"Which env?","choices":["dev","prod"],"multi_select":false}\n\n`,
      `id: 4\ndata: {"event":"reasoning.available","run_id":"run-1","timestamp":2,"text":"thinking…"}\n\n`,
      `id: 5\ndata: {"event":"replay.truncated","run_id":"run-1","timestamp":3,"oldest_retained_seq":40,"requested_seq":9}\n\n`,
    ];
    const events = await collect(sseClient(frames.join("")));
    expect(events.map((e) => e.type)).toEqual(["clarify_required", "reasoning", "replay_truncated"]);
    expect(events[0]).toMatchObject({ requestId: "clar-1", executionGeneration: 2, choices: ["dev", "prod"] });
    expect(events[1]).toMatchObject({ type: "reasoning", text: "thinking…", seq: 4 });
    expect(events[2]).toMatchObject({ type: "replay_truncated", oldestRetainedSeq: 40, requestedSeq: 9 });
  });

  it("sends Last-Event-ID when resuming from a seq", async () => {
    const seen: Array<Record<string, string>> = [];
    await collect(sseClient(`data: {"event":"message.delta","run_id":"run-1","timestamp":1,"delta":"hi"}\n\n`, seen), {
      lastSeq: 41,
    });
    expect(seen[0]?.["Last-Event-ID"]).toBe("41");
  });

  it("submitApproval uses the exact authority body when generation resolves", async () => {
    const { client, calls } = makeClient((url) => {
      if (url.endsWith("/approval")) return { resolved: 1 };
      // GET /v1/runs/{id}: canonical authority projection.
      return {
        run_id: "run-1",
        status: "waiting_for_approval",
        admission_id: "adm-1",
        execution_generation: 9,
        pending_controls: [
          { kind: "approval", prompt_id: "req-9", execution_generation: 9, choices: ["once", "deny"] },
        ],
      };
    });
    await client.submitApproval("chief-of-staff", "run-1", { approvalId: "local-row-id", approved: true });
    const post = calls.find((c) => c.url.endsWith("/approval"));
    expect(post).toBeDefined();
    expect(JSON.parse(String(post?.body))).toEqual({ request_id: "req-9", execution_generation: 9, choice: "once" });
  });

  it("submitApproval falls back to the legacy {choice, request_id} body without authority identity", async () => {
    const { client, calls } = makeClient((url) => {
      if (url.endsWith("/approval")) return { resolved: 1 };
      return { run_id: "run-1", status: "waiting_for_approval" };
    });
    await client.submitApproval("chief-of-staff", "run-1", {
      requestId: "req-legacy",
      choice: "session",
      approved: true,
    });
    const post = calls.find((c) => c.url.endsWith("/approval"));
    expect(JSON.parse(String(post?.body))).toEqual({ choice: "session", request_id: "req-legacy" });
  });

  it("submitApproval honors an explicit choice and rejects invalid choices locally", async () => {
    const { client, calls } = makeClient((url) => {
      if (url.endsWith("/approval")) return { resolved: 1 };
      return { run_id: "run-1", status: "running", execution_generation: 1 };
    });
    await client.submitApproval("chief-of-staff", "run-1", {
      requestId: "r1",
      executionGeneration: 1,
      choice: "always",
    });
    const post = calls.find((c) => c.url.endsWith("/approval"));
    expect(JSON.parse(String(post?.body))).toEqual({ request_id: "r1", execution_generation: 1, choice: "always" });
    await expect(
      client.submitApproval("chief-of-staff", "run-1", { choice: "whatever" as never }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("submitApproval refuses to guess among multiple pending prompts without an exact id", async () => {
    const { client, calls } = makeClient((url) => {
      if (url.endsWith("/approval")) return { resolved: 1 };
      return {
        run_id: "run-1",
        status: "waiting_for_approval",
        execution_generation: 5,
        pending_controls: [
          { kind: "approval", prompt_id: "req-a", execution_generation: 5 },
          { kind: "approval", prompt_id: "req-b", execution_generation: 5 },
        ],
      };
    });
    await expect(
      client.submitApproval("chief-of-staff", "run-1", { approvalId: "local-row-not-a-request-id", approved: true }),
    ).rejects.toMatchObject({ statusCode: 409 });
    // Exact weak-candidate match resolves the ambiguity.
    await client.submitApproval("chief-of-staff", "run-1", { approvalId: "req-b", approved: false });
    const post = calls.find((c) => c.url.endsWith("/approval"));
    expect(JSON.parse(String(post?.body))).toEqual({ request_id: "req-b", execution_generation: 5, choice: "deny" });
  });

  it("submitClarification resolves authority identity from pending_controls", async () => {
    const { client, calls } = makeClient((url) => {
      if (url.endsWith("/clarify")) return { status: "resolved" };
      return {
        run_id: "run-1",
        status: "waiting_for_clarification",
        execution_generation: 3,
        pending_controls: [{ kind: "clarify", prompt_id: "clar-77", execution_generation: 3, question: "Which?" }],
      };
    });
    await client.submitClarification("chief-of-staff", "run-1", "dev");
    const post = calls.find((c) => c.url.endsWith("/clarify"));
    expect(JSON.parse(String(post?.body))).toEqual({
      request_id: "clar-77",
      execution_generation: 3,
      answer: "dev",
    });
  });

  it("createRun sends only gateway-read fields (model/provider/model_options/instructions/author/history)", async () => {
    const { client, calls } = makeClient(() => ({ run_id: "run-9", status: "started" }));
    await client.createRun({
      profileSlug: "chief-of-staff",
      prompt: "hello",
      sessionKey: "h365:p:c1",
      projectId: "proj-1",
      correlationId: "corr-1",
      model: "deepseek-v4",
      provider: "openrouter",
      modelOptions: { reasoningEffort: "high", fast: true },
      instructions: "Be brief.",
      author: { id: "oid-1", name: "Owner", isBot: false },
      conversationHistory: [{ role: "user", content: "earlier" }],
      previousResponseId: "resp-1",
    });
    const body = JSON.parse(String(calls[0]?.body)) as Record<string, unknown>;
    expect(body).toEqual({
      input: "hello",
      session_id: "h365:p:c1",
      model: "deepseek-v4",
      provider: "openrouter",
      model_options: { reasoning: { enabled: true, effort: "high" }, reasoning_effort: "high", fast: true },
      instructions: "Be brief.",
      author: { id: "oid-1", name: "Owner", is_bot: false },
      conversation_history: [{ role: "user", content: "earlier" }],
      previous_response_id: "resp-1",
    });
    expect(body).not.toHaveProperty("prompt");
    expect(body).not.toHaveProperty("metadata");
    expect(body).not.toHaveProperty("session_key");
  });

  it("listSessionsPage forwards paging params and surfaces has_more", async () => {
    const { client, calls } = makeClient(() => ({
      object: "list",
      data: [{ id: "s1" }],
      limit: 1,
      offset: 0,
      has_more: true,
    }));
    const page = await client.listSessionsPage("chief-of-staff", { limit: 1, offset: 0, title: "Alpha" });
    expect(page).toMatchObject({ limit: 1, offset: 0, hasMore: true });
    expect(calls[0]?.url).toContain("limit=1");
    expect(calls[0]?.url).toContain("title=Alpha");
  });

  it("getRoomCapabilities sends the HermesRoom scheme, never Bearer", async () => {
    const { client, calls } = makeClient(() => ({ object: "hermes.room_member.capabilities" }));
    await client.getRoomCapabilities("chief-of-staff", "grant-xyz");
    expect(calls[0]?.headers.authorization).toBe("HermesRoom grant-xyz");
  });

  it("probeCapabilities derives jobs/roomGrants for 0.23.1 despite the silent capabilities payload", async () => {
    const { client } = makeClient((url) => {
      if (url.endsWith("/health/detailed")) return { status: "ok", version: "0.23.1" };
      if (url.endsWith("/v1/capabilities")) {
        return {
          features: {
            run_submission: true,
            jobs_admin: false,
            runs_idempotency: { supported: true, durable: true },
            reasoning_streaming: true,
            session_chat: true,
            cors: false,
          },
          endpoints: { runs: { method: "POST", path: "/v1/runs" } },
        };
      }
      return {};
    });
    const caps = await client.probeCapabilities();
    expect(caps.jobsApi).toBe(true);
    expect(caps.roomGrants).toBe(true);
    expect(caps.runsIdempotency).toBe(true);
    expect(caps.reasoningStreaming).toBe(true);
    expect(caps.sessionChat).toBe(true);
  });
});

describe("HermesGatewayClient path-segment validation (SEC-2)", () => {
  it("rejects dot-segment parents/profiles/ids before any fetch, as HTTP 400", async () => {
    const { client, calls } = makeClient(() => ({}));
    await expect(client.getRun("..", "run-1")).rejects.toMatchObject({ statusCode: 400 });
    await expect(client.getRun(".", "run-1")).rejects.toBeInstanceOf(HermesApiError);
    await expect(client.listSessions("..")).rejects.toMatchObject({ statusCode: 400 });
    await expect(client.getRun("chief-of-staff", "..")).rejects.toMatchObject({ statusCode: 400 });
    await expect(client.getRun("chief-of-staff", "a/b")).rejects.toMatchObject({ statusCode: 400 });
    await expect(client.getRun("chief-of-staff", "a%2fb")).rejects.toMatchObject({ statusCode: 400 });
    expect(calls).toHaveLength(0);
  });
});
