import { afterEach, describe, expect, it, vi } from "vitest";
import { ActivityFire } from "../services/integration/src/activity-fire.js";

const ownerOid = "33333333-3333-3333-3333-333333333333";

interface CapturedCall {
  url: string;
  method: string;
  authorization: string | null;
  body: string;
}

function fakeFetch(
  calls: CapturedCall[],
  opts?: { tokenFails?: boolean; graphStatus?: number; graphStatusFor?: (url: string) => number | undefined },
) {
  return (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const headers = new Headers(init?.headers as HeadersInit | undefined);
    calls.push({
      url: u,
      method: init?.method ?? "GET",
      authorization: headers.get("authorization"),
      body: typeof init?.body === "string" ? init.body : "",
    });
    if (u.includes("login.microsoftonline.com")) {
      if (opts?.tokenFails) {
        return { ok: false, status: 401, json: async () => ({}), text: async () => "bad secret" } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: "app-token", expires_in: 3600 }),
        text: async () => "",
      } as unknown as Response;
    }
    const graphStatus = opts?.graphStatusFor?.(u) ?? opts?.graphStatus ?? 204;
    return {
      ok: graphStatus >= 200 && graphStatus < 300,
      status: graphStatus,
      json: async () => ({}),
      text: async () => "",
      headers: { get: () => null },
    } as unknown as Response;
  }) as typeof fetch;
}

function buildFire(
  calls: CapturedCall[],
  opts?: {
    tokenFails?: boolean;
    graphStatus?: number;
    graphStatusFor?: (url: string) => number | undefined;
    enabled?: boolean;
    recipients?: string[];
    recipientResolver?: () => string[];
  },
) {
  const logs: Array<{ level: string; event: string }> = [];
  const fire = new ActivityFire({
    botAppId: opts?.enabled === false ? "" : "22222222-2222-2222-2222-222222222222",
    botAppPassword: opts?.enabled === false ? "" : "secret",
    botTenantId: "11111111-1111-1111-1111-111111111111",
    recipientOids: opts?.recipientResolver ?? opts?.recipients ?? [ownerOid],
    publicBaseUrl: "https://mac.tailnet.ts.net/",
    fetchImpl: fakeFetch(calls, opts),
    log: (level, event) => logs.push({ level, event }),
  });
  return { fire, logs };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ActivityFire (server-side approval ping)", () => {
  it("acquires an app token and posts sendActivityNotification per recipient", async () => {
    const calls: CapturedCall[] = [];
    const { fire, logs } = buildFire(calls);
    await fire.fireApprovalCreated("appr-1", "chief-of-staff");

    const tokenCalls = calls.filter((c) => c.url.includes("login.microsoftonline.com"));
    const graphCalls = calls.filter((c) => c.url.includes("sendActivityNotification"));
    expect(tokenCalls).toHaveLength(1);
    expect(tokenCalls[0]?.body).toContain("scope=https%3A%2F%2Fgraph.microsoft.com%2F.default");
    expect(graphCalls).toHaveLength(1);
    expect(graphCalls[0]?.url).toContain(`/users/${ownerOid}/teamwork/sendActivityNotification`);
    expect(graphCalls[0]?.authorization).toBe("Bearer app-token");
    const body = JSON.parse(graphCalls[0]?.body ?? "{}") as { activityType?: string; topic?: { webUrl?: string } };
    expect(body.activityType).toBe("taskCreated");
    expect(body.topic?.webUrl).toBe("https://mac.tailnet.ts.net/app/");
    expect(logs.some((l) => l.event === "teams.activity_fire_sent")).toBe(true);
  });

  it("de-dupes per approval id and caches the app token", async () => {
    const calls: CapturedCall[] = [];
    const { fire } = buildFire(calls);
    await fire.fireApprovalCreated("appr-1");
    await fire.fireApprovalCreated("appr-1");
    await fire.fireApprovalCreated("appr-2");
    expect(calls.filter((c) => c.url.includes("login.microsoftonline.com"))).toHaveLength(1);
    expect(calls.filter((c) => c.url.includes("sendActivityNotification"))).toHaveLength(2);
  });

  it("evaluates a recipient resolver per fire (store-backed owners join without restart)", async () => {
    const calls: CapturedCall[] = [];
    const secondOid = "55555555-5555-5555-5555-555555555555";
    let current = [ownerOid];
    const { fire } = buildFire(calls, { recipientResolver: () => current });

    await fire.fireApprovalCreated("appr-resolver-1");
    const graphCalls = () => calls.filter((c) => c.url.includes("sendActivityNotification"));
    expect(graphCalls()).toHaveLength(1);
    expect(graphCalls()[0]?.url).toContain(`/users/${ownerOid}/`);

    current = [ownerOid, secondOid]; // owner provisioned after first fire
    await fire.fireApprovalCreated("appr-resolver-2");
    expect(graphCalls()).toHaveLength(3);
    expect(graphCalls().some((c) => c.url.includes(`/users/${secondOid}/`))).toBe(true);

    current = []; // resolver empties: fire is a no-op, zero network
    const before = calls.length;
    await fire.fireApprovalCreated("appr-resolver-3");
    expect(calls).toHaveLength(before);
  });

  it("is a no-op without bot credentials or an approval id (zero network)", async () => {
    const calls: CapturedCall[] = [];
    const disabled = buildFire(calls, { enabled: false });
    await disabled.fire.fireApprovalCreated("appr-1");
    const enabled = buildFire(calls);
    await enabled.fire.fireApprovalCreated("");
    await enabled.fire.fireApprovalCreated(undefined);
    expect(calls).toHaveLength(0);
  });

  it("isolates per-recipient failures: other recipients still notified, failures counted", async () => {
    const calls: CapturedCall[] = [];
    const secondOid = "66666666-6666-6666-6666-666666666666";
    const { fire, logs } = buildFire(calls, {
      recipients: [ownerOid, secondOid],
      graphStatusFor: (url) => (url.includes(ownerOid) ? 403 : 204),
    });
    await expect(fire.fireApprovalCreated("appr-partial")).resolves.toBeUndefined();
    const graphCalls = calls.filter((c) => c.url.includes("sendActivityNotification"));
    expect(graphCalls).toHaveLength(2); // second recipient attempted despite first failing
    expect(logs.some((l) => l.event === "teams.activity_fire_sent")).toBe(true);
    expect(logs.some((l) => l.event === "teams.activity_fire_failed")).toBe(true);
  });

  it("retries after token failure instead of deduping the approval away", async () => {
    vi.useFakeTimers();
    try {
      const calls: CapturedCall[] = [];
      const opts = { tokenFails: true };
      const { fire } = buildFire(calls, opts);
      await fire.fireApprovalCreated("appr-retry");
      opts.tokenFails = false;
      // A duplicate broadcast while the retry is pending coalesces (no
      // immediate second attempt); the scheduled retry does the work.
      await fire.fireApprovalCreated("appr-retry");
      expect(calls.filter((c) => c.url.includes("login.microsoftonline.com"))).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(30_000);
      // Token endpoint hit twice (failed attempt + successful retry), graph sent once.
      expect(calls.filter((c) => c.url.includes("login.microsoftonline.com"))).toHaveLength(2);
      expect(calls.filter((c) => c.url.includes("sendActivityNotification"))).toHaveLength(1);
      // And now it IS deduped.
      await fire.fireApprovalCreated("appr-retry");
      expect(calls.filter((c) => c.url.includes("sendActivityNotification"))).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries when every recipient send fails, dedupes after a success", async () => {
    vi.useFakeTimers();
    try {
      const calls: CapturedCall[] = [];
      const opts = { graphStatus: 403 };
      const { fire } = buildFire(calls, opts);
      await fire.fireApprovalCreated("appr-flaky");
      opts.graphStatus = 204;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(calls.filter((c) => c.url.includes("sendActivityNotification"))).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries only the failed recipients after a partial delivery", async () => {
    vi.useFakeTimers();
    try {
      const calls: CapturedCall[] = [];
      const secondOid = "66666666-6666-6666-6666-666666666666";
      let ownerFails = true;
      const { fire } = buildFire(calls, {
        recipients: [ownerOid, secondOid],
        graphStatusFor: (url) => (url.includes(ownerOid) && ownerFails ? 403 : 204),
      });
      await fire.fireApprovalCreated("appr-partial-retry");
      const before = calls.filter((c) => c.url.includes("sendActivityNotification"));
      expect(before).toHaveLength(2);
      ownerFails = false;
      await vi.advanceTimersByTimeAsync(30_000);
      const after = calls.filter((c) => c.url.includes("sendActivityNotification"));
      // Retry re-attempts ONLY the failed recipient.
      expect(after).toHaveLength(3);
      expect(after[2]?.url).toContain(`/users/${ownerOid}/`);
      // Deduped after the retry completed delivery.
      await fire.fireApprovalCreated("appr-partial-retry");
      await vi.advanceTimersByTimeAsync(600_000);
      expect(calls.filter((c) => c.url.includes("sendActivityNotification"))).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("warns at construction when disabled so misconfiguration is diagnosable", () => {
    const { logs } = buildFire([], { enabled: false });
    expect(logs).toContainEqual({ level: "warn", event: "teams.activity_fire_disabled" });
  });

  it("logs and swallows token/graph failures", async () => {
    const calls: CapturedCall[] = [];
    const tokenFail = buildFire(calls, { tokenFails: true });
    await expect(tokenFail.fire.fireApprovalCreated("appr-9")).resolves.toBeUndefined();
    expect(tokenFail.logs.some((l) => l.event === "teams.activity_fire_failed")).toBe(true);

    const graphFail = buildFire([], { graphStatus: 403 });
    await expect(graphFail.fire.fireApprovalCreated("appr-10")).resolves.toBeUndefined();
    expect(graphFail.logs.some((l) => l.event === "teams.activity_fire_failed")).toBe(true);
  });
});
