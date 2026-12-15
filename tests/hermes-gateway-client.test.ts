import { describe, expect, it } from "vitest";
import { extractUsage, HermesApiError, HermesGatewayClient } from "@hermes365/hermes-client";

type RecordedCall = { url: string; method: string; body: unknown };

function makeClient(handler: (url: string) => Record<string, unknown>) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: (init?.method ?? "GET").toUpperCase(), body: init?.body ?? null });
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

  it("inviteRoomMember posts the payload to the profile invitations endpoint (reserved surface)", async () => {
    const { client, calls } = makeClient(() => ({ invitation_id: "inv-1", status: "pending" }));
    const res = await client.inviteRoomMember("chief-of-staff", { member: "docs-writer", role: "contributor" });
    expect(res).toMatchObject({ invitation_id: "inv-1" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://127.0.0.1:8642/p/chief-of-staff/v1/room-members/invitations");
    expect(calls[0]?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.body))).toEqual({ member: "docs-writer", role: "contributor" });
  });

  it("getRoomCapabilities probes the profile capabilities endpoint (reserved surface)", async () => {
    const { client, calls } = makeClient(() => ({ room_grants: false }));
    const res = await client.getRoomCapabilities("chief-of-staff");
    expect(res).toMatchObject({ room_grants: false });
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
