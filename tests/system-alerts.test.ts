import { describe, expect, it } from "vitest";
import {
  computeSystemAlerts,
  createSystemAlertEvaluator,
  type SystemAlertInput,
} from "../services/integration/src/system-alerts.js";

const NOW = Date.parse("2026-12-15T12:00:00Z");
const HOUR = 60 * 60 * 1000;

function healthy(overrides: Partial<SystemAlertInput> = {}): SystemAlertInput {
  return {
    dbIntegrityOk: true,
    scheduledBackupCount: 2,
    newestScheduledBackupMs: NOW - HOUR,
    deadLetteredApprovals: 0,
    watcherFailingBoards: [],
    unhandledRejections: 0,
    nowMs: NOW,
    ...overrides,
  };
}

describe("computeSystemAlerts", () => {
  it("returns no alerts for a healthy snapshot", () => {
    expect(computeSystemAlerts(healthy())).toEqual([]);
  });

  it("flags db integrity failure first", () => {
    expect(computeSystemAlerts(healthy({ dbIntegrityOk: false }))[0]).toBe("db_integrity_failed");
  });

  it("distinguishes no backup from stale backup at the 48h boundary", () => {
    expect(computeSystemAlerts(healthy({ scheduledBackupCount: 0, newestScheduledBackupMs: NOW - HOUR }))).toContain(
      "no_scheduled_backup",
    );
    expect(computeSystemAlerts(healthy({ newestScheduledBackupMs: NOW - 48 * HOUR }))).not.toContain(
      "stale_scheduled_backup",
    );
    expect(computeSystemAlerts(healthy({ newestScheduledBackupMs: NOW - 48 * HOUR - 1 }))).toContain(
      "stale_scheduled_backup",
    );
  });

  it("flags dead letters, watcher failures (only when watching), and rejection storms at threshold", () => {
    const alerts = computeSystemAlerts(
      healthy({ deadLetteredApprovals: 2, watcherFailingBoards: ["default"], unhandledRejections: 10 }),
    );
    expect(alerts).toEqual(["dead_lettered_approvals", "kanban_watcher_failing", "unhandled_rejections"]);
    expect(computeSystemAlerts(healthy({ unhandledRejections: 9 }))).not.toContain("unhandled_rejections");
    expect(computeSystemAlerts(healthy({ watcherFailingBoards: null }))).not.toContain("kanban_watcher_failing");
  });
});

describe("createSystemAlertEvaluator", () => {
  function harness(initial: string[]) {
    let current = initial;
    const broadcasts: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const audits: Array<{ action: string; alert: string }> = [];
    const errors: unknown[] = [];
    const evaluator = createSystemAlertEvaluator({
      computeAlerts: () => current,
      broadcast: (e) => broadcasts.push(e),
      audit: (action, alert) => audits.push({ action, alert }),
      onError: (err) => errors.push(err),
      intervalMs: 10,
    });
    return {
      evaluator,
      broadcasts,
      audits,
      errors,
      setAlerts: (next: string[]) => {
        current = next;
      },
    };
  }

  it("raises active alerts on first tick, stays silent when steady, emits transitions only", () => {
    const h = harness(["no_scheduled_backup", "dead_lettered_approvals"]);
    expect(h.evaluator.tick()).toEqual(["no_scheduled_backup", "dead_lettered_approvals"]);
    expect(h.broadcasts.map((b) => b.payload.alert)).toEqual(["no_scheduled_backup", "dead_lettered_approvals"]);
    expect(h.broadcasts.every((b) => b.type === "system.alert" && b.payload.transition === "raised")).toBe(true);
    expect(h.audits).toEqual([
      { action: "system.alert_raised", alert: "no_scheduled_backup" },
      { action: "system.alert_raised", alert: "dead_lettered_approvals" },
    ]);

    h.evaluator.tick(); // steady state: silent
    expect(h.broadcasts).toHaveLength(2);

    h.setAlerts(["dead_lettered_approvals", "kanban_watcher_failing"]);
    h.evaluator.tick();
    expect(h.broadcasts.slice(2).map((b) => [b.payload.alert, b.payload.transition])).toEqual([
      ["kanban_watcher_failing", "raised"],
      ["no_scheduled_backup", "resolved"],
    ]);
    expect(h.audits.slice(2)).toEqual([
      { action: "system.alert_raised", alert: "kanban_watcher_failing" },
      { action: "system.alert_resolved", alert: "no_scheduled_backup" },
    ]);
    expect(h.evaluator.current()).toEqual(["dead_lettered_approvals", "kanban_watcher_failing"]);
  });

  it("survives compute failures without losing the current set", () => {
    const broadcasts: Array<{ payload: Record<string, unknown> }> = [];
    const errors: unknown[] = [];
    let fail = false;
    const evaluator = createSystemAlertEvaluator({
      computeAlerts: () => {
        if (fail) throw new Error("store down");
        return ["unhandled_rejections"];
      },
      broadcast: (e) => broadcasts.push(e),
      audit: () => undefined,
      onError: (err) => errors.push(err),
    });
    expect(evaluator.tick()).toEqual(["unhandled_rejections"]);
    fail = true;
    expect(evaluator.tick()).toEqual(["unhandled_rejections"]);
    expect(errors).toHaveLength(1);
    fail = false;
    expect(evaluator.tick()).toEqual(["unhandled_rejections"]);
    expect(broadcasts).toHaveLength(1); // no duplicate raise after recovery
  });

  it("start() ticks immediately and stop() halts the timer", async () => {
    const h = harness([]);
    h.evaluator.start();
    expect(h.broadcasts).toHaveLength(0);
    h.setAlerts(["db_integrity_failed"]);
    await new Promise((r) => setTimeout(r, 45));
    expect(h.broadcasts).toHaveLength(1);
    h.evaluator.stop();
    h.setAlerts([]);
    await new Promise((r) => setTimeout(r, 35));
    expect(h.broadcasts).toHaveLength(1);
  });
});
