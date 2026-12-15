import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HermesGatewayClient, HermesOfflineError } from "@hermes365/hermes-client";
import { Hermes365Store } from "@hermes365/persistence";

describe("Phase 6: Security, Resilience & Backup Hardening", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses non-loopback Hermes gateway URLs by default and reports offline state", async () => {
    expect(
      () =>
        new HermesGatewayClient({
          baseUrl: "https://public-gateway.example.com",
          apiServerKey: "strong-key-1234567890",
        }),
    ).toThrow(/non-loopback/);

    const offlineClient = new HermesGatewayClient({
      baseUrl: "http://127.0.0.1:1",
      apiServerKey: "strong-key-1234567890",
      fetchImpl: async () => {
        throw new Error("ECONNREFUSED");
      },
    });

    const caps = await offlineClient.probeCapabilities();
    expect(caps.gatewayReachable).toBe(false);
    expect(caps.runsApi).toBe(false);

    await expect(offlineClient.createRun({ profileSlug: "chief-of-staff", prompt: "ping" })).rejects.toThrow(
      HermesOfflineError,
    );
  });

  it("persists project decisions (Migration v2) and backs up SQLite cleanly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "h365-backup-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "live.db");
    const backupPath = join(dir, "backup.db");

    const store = new Hermes365Store(dbPath);
    try {
      const now = new Date().toISOString();
      store.upsertProject({
        id: "proj-1",
        slug: "hanterill",
        name: "Hanterill",
        description: "Test project",
        status: "active",
        priority: "high",
        hermesProjectSlug: "hanterill",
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

      const decision = store.recordDecision({
        projectId: "proj-1",
        title: "Use Tailscale Funnel",
        rationale: "Zero domain cost and automatic Let's Encrypt TLS.",
        recordedByOid: "owner-1",
      });
      expect(decision.title).toBe("Use Tailscale Funnel");

      await store.backupTo(backupPath);
      // Atomic publish leaves no temp siblings behind on success.
      expect(readdirSync(dir).filter((f) => f.includes(".tmp-"))).toEqual([]);
    } finally {
      store.close();
    }

    const restored = new Hermes365Store(backupPath);
    try {
      const decisions = restored.listDecisions("proj-1");
      expect(decisions).toHaveLength(1);
      expect(decisions[0]?.title).toBe("Use Tailscale Funnel");
    } finally {
      restored.close();
    }
  });
});
