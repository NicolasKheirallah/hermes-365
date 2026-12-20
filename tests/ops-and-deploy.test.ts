import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderNewsyslogConf } from "../scripts/deploy/lib.mjs";
import { computePrunableReleases, selectRollbackTarget } from "../scripts/deploy-release.mjs";
import { buildSystemAlertCard, buildSystemStatusCard, handleSystemOpsAction } from "@hermes365/teams-adapter";
import { clearRecentLogs, getRecentLogs, initLogLevel, logEvent } from "../services/integration/src/logger.js";
import { createSleepGuard } from "../services/integration/src/sleep-guard.js";

describe("Deployment & log rotation helpers", () => {
  it("renders newsyslog template with user home and username", () => {
    const tpl = readFileSync(resolve("infrastructure/launchd/com.hermes365.newsyslog.conf.template"), "utf8");
    const rendered = renderNewsyslogConf(tpl, { homeDir: "/Users/alice", username: "alice" });
    expect(rendered).toContain("/Users/alice/.hermes365/logs/integration.stdout.log");
    expect(rendered).toContain("alice:staff 600 7");
    expect(rendered).not.toContain("REPLACE_");
  });

  it("launchd plist template includes ExitTimeOut and ProcessType", () => {
    const plist = readFileSync(resolve("infrastructure/launchd/com.hermes365.integration.plist.template"), "utf8");
    expect(plist).toContain("<key>ExitTimeOut</key>");
    expect(plist).toContain("<key>ProcessType</key>");
    expect(plist).toContain("<string>Interactive</string>");
  });

  it("selectRollbackTarget picks the newest release other than current", () => {
    const releases = ["v0.4.0-2026-01-01", "v0.4.0-2026-01-03", "v0.4.0-2026-01-02"];
    expect(selectRollbackTarget(releases, "v0.4.0-2026-01-03")).toBe("v0.4.0-2026-01-02");
    expect(selectRollbackTarget(["v0.4.0-2026-01-03"], "v0.4.0-2026-01-03")).toBeNull();
  });

  it("computePrunableReleases always keeps current release and newest N", () => {
    const releases = ["v0.4.0-2026-01-01", "v0.4.0-2026-01-02", "v0.4.0-2026-01-03", "v0.4.0-2026-01-04"];
    const prunable = computePrunableReleases(releases, "v0.4.0-2026-01-01", 2);
    expect(prunable).toEqual(["v0.4.0-2026-01-02"]);
  });
});

describe("Redacted log ring buffer", () => {
  beforeEach(() => {
    clearRecentLogs();
    initLogLevel("debug");
  });

  it("redacts secret-like keys and bearer/JWT tokens while preserving correlationId", () => {
    logEvent("warn", "ops.test", {
      correlationId: "corr-123",
      apiKey: "super-secret-key",
      authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature1234",
      nested: {
        message: "Failed with Bearer abc.def.ghi",
        password: "pw",
      },
    });
    const logs = getRecentLogs({ minLevel: "warn", correlationId: "corr-123" });
    expect(logs).toHaveLength(1);
    const first = logs[0];
    if (!first) throw new Error("Expected one log entry");
    expect(first.fields.apiKey).toBe("[REDACTED]");
    expect(first.fields.authorization).toBe("[REDACTED]");
    expect((first.fields.nested as Record<string, unknown>).password).toBe("[REDACTED]");
    expect(String((first.fields.nested as Record<string, unknown>).message)).toContain("[REDACTED]");
    expect(String((first.fields.nested as Record<string, unknown>).message)).not.toContain("abc.def.ghi");
  });
});

describe("Activity-scoped sleep guard", () => {
  it("acquires caffeinate only when enabled on darwin with active runs and releases when idle", () => {
    const killed = vi.fn();
    const spawnImpl = vi.fn(() => {
      const ee = new EventEmitter() as EventEmitter & { kill: typeof killed; unref: () => void };
      ee.kill = killed;
      ee.unref = () => undefined;
      return ee as unknown as ReturnType<typeof import("node:child_process").spawn>;
    });
    const events: string[] = [];
    const guard = createSleepGuard({
      enabled: true,
      platform: "darwin",
      spawnImpl: spawnImpl as unknown as typeof import("node:child_process").spawn,
      onEvent: (e) => events.push(e),
    });

    guard.sync(0);
    expect(guard.isHolding()).toBe(false);
    expect(spawnImpl).not.toHaveBeenCalled();

    guard.sync(2);
    expect(guard.isHolding()).toBe(true);
    expect(spawnImpl).toHaveBeenCalledTimes(1);

    guard.sync(0);
    expect(guard.isHolding()).toBe(false);
    expect(killed).toHaveBeenCalledWith("SIGTERM");
    expect(events).toEqual(["acquired", "released"]);
  });
});

describe("Teams ops Adaptive Cards & fail-closed ops actions", () => {
  it("builds interactive status and alert cards", () => {
    const statusCard = buildSystemStatusCard({
      gatewayReachable: true,
      hermesVersion: "v0.23.1",
      tunnelProvider: "tailscale",
      tunnelConnected: true,
      uptimeMs: 125 * 60_000,
      agentsCount: 12,
      activeRunsCount: 1,
      pendingApprovalsCount: 2,
      alerts: ["stale_scheduled_backup"],
      publicBaseUrl: "https://mac.tailnet.ts.net",
    });
    expect(statusCard.type).toBe("AdaptiveCard");
    expect(JSON.stringify(statusCard)).toContain("h365_ops");
    expect(JSON.stringify(statusCard)).toContain("https://mac.tailnet.ts.net/app/diagnostics");

    const alertCard = buildSystemAlertCard({
      alert: "db_integrity_failed",
      transition: "raised",
      activeAlerts: ["db_integrity_failed"],
      publicBaseUrl: "https://mac.tailnet.ts.net",
    });
    expect(JSON.stringify(alertCard)).toContain("System Alert Raised");
  });

  it("denies non-owner h365_ops actions and allows owner restart_gateway", async () => {
    const auditEvents: Array<Record<string, unknown>> = [];
    const onRestartGateway = vi.fn(async () => undefined);
    const deps = {
      store: { appendAuditEvent: (e: Record<string, unknown>) => auditEvents.push(e) } as never,
      hermesClient: {} as never,
      proactiveSender: { send: vi.fn(async () => ({ activityId: "1" })) },
      hasCollaboratorRole: () => true,
      isOwner: (oid: string) => oid === "owner-1",
      onRestartGateway,
    };

    const denied = await handleSystemOpsAction(deps, {
      value: { op: "restart_gateway" },
      actorOid: "viewer-1",
      tenantId: "t-1",
      correlationId: "c-1",
    });
    expect(denied.status).toBe(403);
    expect(onRestartGateway).not.toHaveBeenCalled();

    const allowed = await handleSystemOpsAction(deps, {
      value: { op: "restart_gateway" },
      actorOid: "owner-1",
      tenantId: "t-1",
      correlationId: "c-2",
    });
    expect(allowed.status).toBe(200);
    expect(onRestartGateway).toHaveBeenCalledTimes(1);
    expect(auditEvents).toHaveLength(2);
  });
});
