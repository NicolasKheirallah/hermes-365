import { afterEach, describe, expect, it } from "vitest";
import { AllowlistPolicy } from "@hermes365/auth";
import type { HermesGatewayClient } from "@hermes365/hermes-client";
import { Hermes365Store } from "@hermes365/persistence";
import { TeamsBotHandler } from "@hermes365/teams-adapter";

const tenantId = "11111111-1111-1111-1111-111111111111";
const ownerOid = "33333333-3333-3333-3333-333333333333";
const viewerOid = "44444444-4444-4444-4444-444444444444";
const collaboratorOid = "55555555-5555-5555-5555-555555555555";

const stores: Hermes365Store[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(cond: () => boolean, ms = 3000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (cond()) return true;
    await sleep(10);
  }
  return cond();
}

type MockRunState = {
  status: string;
  outputText: string | null;
  error?: string | null;
  admissionId?: string;
  executionGeneration?: number;
};

function buildBot(opts: {
  /** "close": stream ends after approval_required; "throw": stream throws AbortError after it. */
  streamMode: "close" | "throw";
  pollMaxAttempts?: number;
  sendFails?: boolean;
  suspendedIntentTtlMs?: number;
  suspendedMaxDeliveryAttempts?: number;
  tenantId?: string;
  store?: Hermes365Store;
}) {
  const store = opts.store ?? new Hermes365Store(":memory:");
  stores.push(store);
  const sent: Array<Record<string, unknown>> = [];
  const resolvedUnknown: Array<{
    profileSlug: string;
    runId: string;
    admissionId: string;
    executionGeneration: number;
  }> = [];
  const runState: MockRunState = { status: "running", outputText: null };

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
    streamRunEvents: async function* () {
      yield approvalEvent;
      if (opts.streamMode === "throw") {
        const err = new Error("The operation was aborted");
        err.name = "AbortError";
        throw err;
      }
    },
    getRun: async (slug: string, runId: string) => ({
      runId,
      profileSlug: slug,
      status: runState.status,
      ...(runState.admissionId !== undefined ? { admissionId: runState.admissionId } : {}),
      ...(runState.executionGeneration !== undefined ? { executionGeneration: runState.executionGeneration } : {}),
      sessionId: null,
      outputText: runState.outputText,
      error: runState.error ?? null,
      startedAt: new Date().toISOString(),
      completedAt: runState.status === "completed" ? new Date().toISOString() : null,
    }),
    resolveUnknownRun: async (profileSlug: string, runId: string, admissionId: string, executionGeneration: number) => {
      resolvedUnknown.push({ profileSlug, runId, admissionId, executionGeneration });
      return { outcome: "interrupted" };
    },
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
        if (opts.sendFails) throw new Error("connector down");
        sent.push(msg as unknown as Record<string, unknown>);
        return { activityId: "act-1" };
      },
    },
    publicBaseUrl: "https://mac.tailnet.ts.net",
    approvalTtlSeconds: 3600,
    maxConcurrentRuns: 3,
    resolveRole: (oid) => (oid === viewerOid ? "viewer" : oid === collaboratorOid ? "collaborator" : "owner"),
    tenantId: opts.tenantId,
    pollIntervalMs: 1,
    pollMaxAttempts: opts.pollMaxAttempts ?? 3,
    suspendedIntentTtlMs: opts.suspendedIntentTtlMs,
    suspendedMaxDeliveryAttempts: opts.suspendedMaxDeliveryAttempts,
  });

  return { store, handler, sent, runState, resolvedUnknown };
}

function dispatchActivity(id: string) {
  return {
    id,
    type: "message",
    channelId: "msteams",
    serviceUrl: "https://smba.trafficmanager.net/teams",
    text: "push the change",
    from: { id: "u1", aadObjectId: collaboratorOid },
    conversation: { id: "conv-9" },
    channelData: { tenant: { id: tenantId } },
  };
}

describe("suspended-stream delivery intent", () => {
  it("stream throws (timeout) after approval_required: catch routes into poll and delivers terminal card", async () => {
    const bot = buildBot({ streamMode: "throw" });
    bot.runState.status = "completed";
    bot.runState.outputText = "Completed after timeout";

    const res = await bot.handler.handleActivity(dispatchActivity("act-timeout-1"));
    expect(res.body.status).toBe("accepted");

    const delivered = await waitFor(() => bot.sent.length >= 2 && bot.store.listActiveRuns().length === 0);
    expect(delivered).toBe(true);
    expect(JSON.stringify(bot.sent[1])).toContain("Completed after timeout");
    expect(bot.store.listSuspendedDeliveryIntents()).toEqual([]);
  });

  it("unresolved after poll bound: delivery intent is persisted and tracking kept", async () => {
    const bot = buildBot({ streamMode: "close", pollMaxAttempts: 2 });
    bot.runState.status = "running";

    const res = await bot.handler.handleActivity(dispatchActivity("act-unresolved-1"));
    expect(res.body.status).toBe("accepted");

    const persisted = await waitFor(() => bot.store.listSuspendedDeliveryIntents().length === 1);
    expect(persisted).toBe(true);
    const [intent] = bot.store.listSuspendedDeliveryIntents();
    expect(intent?.runId).toBe("run-bot-1");
    expect(intent?.profileSlug).toBe("chief-of-staff");
    expect(intent?.conversationId).toBe("conv-9");
    expect(intent?.serviceUrl).toBe("https://smba.trafficmanager.net/teams");
    expect(bot.store.listActiveRuns().some((r) => r.runId === "run-bot-1")).toBe(true);
    expect(bot.sent.length).toBe(1); // approval card only
  });

  it("deliverSuspendedOutcomeIfTerminal: pending while non-terminal, delivers late outcome and clears intent + tracking", async () => {
    const bot = buildBot({ streamMode: "close", pollMaxAttempts: 2 });
    bot.runState.status = "running";
    await bot.handler.handleActivity(dispatchActivity("act-late-1"));
    expect(await waitFor(() => bot.store.listSuspendedDeliveryIntents().length === 1)).toBe(true);

    // Still awaiting a human decision in Hermes: no-op, intent kept, nothing sent.
    bot.runState.status = "awaiting_approval";
    expect(await bot.handler.deliverSuspendedOutcomeIfTerminal("run-bot-1")).toBe("pending");
    expect(bot.sent.length).toBe(1);
    expect(bot.store.listSuspendedDeliveryIntents().length).toBe(1);

    // Run terminates after the poll window: helper delivers, clears, untracks.
    bot.runState.status = "completed";
    bot.runState.outputText = "Late delivery output";
    expect(await bot.handler.deliverSuspendedOutcomeIfTerminal("run-bot-1")).toBe("delivered");
    expect(bot.sent.length).toBe(2);
    expect(JSON.stringify(bot.sent[1])).toContain("Late delivery output");
    expect(bot.store.listSuspendedDeliveryIntents()).toEqual([]);
    expect(bot.store.listActiveRuns()).toEqual([]);

    // Second call is a harmless no-op.
    expect(await bot.handler.deliverSuspendedOutcomeIfTerminal("run-bot-1")).toBe("not_found");
    expect(bot.sent.length).toBe(2);
  });

  it("unknown run: suspended delivery resolves via admission identity and delivers interrupted outcome", async () => {
    const bot = buildBot({ streamMode: "close", pollMaxAttempts: 2 });
    bot.runState.status = "running";
    await bot.handler.handleActivity(dispatchActivity("act-unknown-1"));
    expect(await waitFor(() => bot.store.listSuspendedDeliveryIntents().length === 1)).toBe(true);

    // Gateway restarted mid-turn: outcome lost, session paused upstream.
    bot.runState.status = "unknown";
    bot.runState.admissionId = "adm-42";
    bot.runState.executionGeneration = 7;
    expect(await bot.handler.deliverSuspendedOutcomeIfTerminal("run-bot-1")).toBe("delivered");
    expect(bot.resolvedUnknown).toEqual([
      { profileSlug: "chief-of-staff", runId: "run-bot-1", admissionId: "adm-42", executionGeneration: 7 },
    ]);
    expect(bot.sent.length).toBe(2);
    expect(JSON.stringify(bot.sent[1])).toContain("resolved as interrupted");
    expect(bot.store.listSuspendedDeliveryIntents()).toEqual([]);
    expect(bot.store.listActiveRuns()).toEqual([]);
  });

  it("unknown run during dispatch poll: resolves and delivers interrupted instead of wedging", async () => {
    const bot = buildBot({ streamMode: "throw" });
    bot.runState.status = "unknown";
    bot.runState.admissionId = "adm-9";
    bot.runState.executionGeneration = 3;

    const res = await bot.handler.handleActivity(dispatchActivity("act-unknown-2"));
    expect(res.body.status).toBe("accepted");

    const delivered = await waitFor(() => bot.sent.length >= 2 && bot.store.listActiveRuns().length === 0);
    expect(delivered).toBe(true);
    expect(bot.resolvedUnknown).toEqual([
      { profileSlug: "chief-of-staff", runId: "run-bot-1", admissionId: "adm-9", executionGeneration: 3 },
    ]);
    expect(JSON.stringify(bot.sent[1])).toContain("resolved as interrupted");
    expect(bot.store.listSuspendedDeliveryIntents()).toEqual([]);
  });

  it("gives up after max failed sends: expired, intent + tracking cleared", async () => {
    const bot = buildBot({ streamMode: "close", sendFails: true, suspendedMaxDeliveryAttempts: 2, tenantId });
    bot.runState.status = "completed";
    bot.runState.outputText = "will fail to send";
    bot.store.trackActiveRun({ runId: "run-bot-1", profileSlug: "chief-of-staff" });
    bot.store.recordSuspendedDeliveryIntent({
      runId: "run-bot-1",
      conversationId: "conv-9",
      serviceUrl: "https://smba.trafficmanager.net/teams",
      accumulatedText: "partial",
    });

    expect(await bot.handler.deliverSuspendedOutcomeIfTerminal("run-bot-1")).toBe("failed");
    expect(bot.store.getSuspendedDeliveryIntent("run-bot-1")?.deliveryAttempts).toBe(1);

    expect(await bot.handler.deliverSuspendedOutcomeIfTerminal("run-bot-1")).toBe("expired");
    expect(bot.store.listAuditEvents(100).some((a) => a.action === "suspended_delivery.gave_up")).toBe(true);
    expect(bot.store.getSuspendedDeliveryIntent("run-bot-1")).toBeNull();
    expect(bot.store.listActiveRuns()).toEqual([]);
    expect(await bot.handler.deliverSuspendedOutcomeIfTerminal("run-bot-1")).toBe("not_found");
  });

  it("expires legacy pre-v9 intents (recordedAt null) via the updated_at TTL fallback", async () => {
    const { DatabaseSync } = await import("node:sqlite");
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "h365-legacy-intent-"));
    const dbPath = join(dir, "hermes365.db");
    const seeded = new Hermes365Store(dbPath);
    seeded.trackActiveRun({ runId: "run-bot-1", profileSlug: "chief-of-staff" });
    seeded.recordSuspendedDeliveryIntent({
      runId: "run-bot-1",
      conversationId: "conv-9",
      serviceUrl: "https://smba.trafficmanager.net/teams",
      accumulatedText: "partial",
    });
    seeded.close();
    // Simulate a pre-v9 row: no recorded_at, old updated_at.
    const raw = new DatabaseSync(dbPath);
    raw
      .prepare("UPDATE active_runs SET delivery_recorded_at = NULL, updated_at = ? WHERE run_id = ?")
      .run(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(), "run-bot-1");
    raw.close();

    const store = new Hermes365Store(dbPath);
    stores.push(store);
    const bot = buildBot({ streamMode: "close", store, suspendedIntentTtlMs: 1000 });
    bot.runState.status = "completed";
    try {
      const intent = store.getSuspendedDeliveryIntent("run-bot-1");
      expect(intent?.recordedAt).toBeNull();
      expect(await bot.handler.deliverSuspendedOutcomeIfTerminal("run-bot-1")).toBe("expired");
      expect(bot.sent.length).toBe(0);
      expect(store.listSuspendedDeliveryIntents()).toEqual([]);
    } finally {
      store.close(); // Windows cannot unlink an open DB file (EBUSY)
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("expires intents past the TTL without sending", async () => {
    const bot = buildBot({ streamMode: "close", suspendedIntentTtlMs: -1, tenantId });
    bot.runState.status = "completed";
    bot.store.trackActiveRun({ runId: "run-bot-1", profileSlug: "chief-of-staff" });
    bot.store.recordSuspendedDeliveryIntent({
      runId: "run-bot-1",
      conversationId: "conv-9",
      serviceUrl: "https://smba.trafficmanager.net/teams",
      accumulatedText: "partial",
    });

    expect(await bot.handler.deliverSuspendedOutcomeIfTerminal("run-bot-1")).toBe("expired");
    expect(bot.store.listAuditEvents(100).some((a) => a.action === "suspended_delivery.expired")).toBe(true);
    expect(bot.sent.length).toBe(0);
    expect(bot.store.listSuspendedDeliveryIntents()).toEqual([]);
    expect(bot.store.listActiveRuns()).toEqual([]);
  });
});
