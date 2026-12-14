import { describe, expect, it } from "vitest";
import { AllowlistPolicy, computeApprovalPayloadHash, generateApprovalNonce } from "@hermes365/auth";
import { Hermes365Store } from "@hermes365/persistence";
import {
  buildApprovalDecisionReceiptCard,
  TeamsBotHandler,
  type AdaptiveCardPayload,
} from "@hermes365/teams-adapter";
import type { HermesGatewayClient } from "@hermes365/hermes-client";

describe("P0/P1 Features — Migration v3, In-Place Card Update, Bot Commands & Task Modules", () => {
  const tenantId = "11111111-1111-1111-1111-111111111111";
  const ownerOid = "33333333-3333-3333-3333-333333333333";

  it("persists Planner idempotency mappings, active runs, and Teams card refs (Migration v3)", () => {
    const store = new Hermes365Store(":memory:");
    try {
      expect(store.getPlannerMapping("K-42")).toBeNull();
      store.savePlannerMapping({
        kanbanTaskId: "K-42",
        plannerTaskId: "planner-99",
        planId: "plan-1",
        bucketId: "bucket-1",
      });
      expect(store.getPlannerMapping("K-42")?.plannerTaskId).toBe("planner-99");

      store.trackActiveRun({ runId: "run-77", profileSlug: "chief-of-staff", projectId: null });
      expect(store.listActiveRuns()).toHaveLength(1);
      store.removeActiveRun("run-77");
      expect(store.listActiveRuns()).toHaveLength(0);
    } finally {
      store.close();
    }
  });

  it("handles Bot slash commands, composeExtension/fetchTask, and in-place Adaptive Card receipt updates", async () => {
    const store = new Hermes365Store(":memory:");
    const sentTexts: string[] = [];
    const updatedCards: Array<{ activityId: string; card: AdaptiveCardPayload }> = [];
    let pausedCalled = false;

    const mockHermes = {
      probeCapabilities: async () => ({
        hermesVersion: "0.23.1",
        gatewayReachable: true,
        runsApi: true,
        profileMultiplexing: true,
        roomGrants: true,
        kanbanCli: true,
        projectsCli: true,
        jobsApi: true,
        teammatesPlugin: true,
        probedAt: new Date().toISOString(),
      }),
      submitApproval: async () => undefined,
    } as unknown as HermesGatewayClient;

    const handler = new TeamsBotHandler({
      store,
      allowlist: new AllowlistPolicy({ allowedTenantId: tenantId, allowedUserOids: [ownerOid] }),
      hermesClient: mockHermes,
      getProfiles: () => [],
      defaultChiefOfStaffSlug: "chief-of-staff",
      publicBaseUrl: "https://mac.tailnet.ts.net",
      approvalTtlSeconds: 3600,
      onPauseResume: async (action) => {
        if (action === "pause") pausedCalled = true;
      },
      proactiveSender: {
        async send(msg) {
          if (msg.text) sentTexts.push(msg.text);
          return { activityId: "act-card-1" };
        },
        async updateActivity(params) {
          updatedCards.push({ activityId: params.activityId, card: params.card });
        },
      },
    });

    try {
      // 1. /status slash command
      const statusRes = await handler.handleActivity({
        type: "message",
        id: "cmd-1",
        text: "/status",
        serviceUrl: "https://smba.trafficmanager.net/emea/",
        conversation: { id: "conv-1", tenantId },
        from: { aadObjectId: ownerOid },
      });
      expect(statusRes.body.command).toBe("status");
      expect(sentTexts[0]).toContain("connected (0.23.1)");

      // 2. /pause kill-switch
      const pauseRes = await handler.handleActivity({
        type: "message",
        id: "cmd-2",
        text: "/pause",
        serviceUrl: "https://smba.trafficmanager.net/emea/",
        conversation: { id: "conv-1", tenantId },
        from: { aadObjectId: ownerOid },
      });
      expect(pauseRes.body.command).toBe("pause");
      expect(pausedCalled).toBe(true);

      // 3. Message Extension fetchTask Task Module
      const taskMod = await handler.handleActivity({
        type: "invoke",
        name: "composeExtension/fetchTask",
        id: "ext-1",
        serviceUrl: "https://smba.trafficmanager.net/emea/",
        conversation: { id: "conv-1", tenantId },
        from: { aadObjectId: ownerOid },
        value: {
          commandId: "createTaskFromMessage",
          messagePayload: { body: { content: "Investigate Teams channel latency" } },
        },
      });
      expect(taskMod.status).toBe(200);
      expect(JSON.stringify(taskMod.body)).toContain("Create Hermes Kanban Task");

      // 4. In-place Adaptive Card update after approval
      const nonce = generateApprovalNonce();
      const approval = store.createApprovalRequest({
        runId: "r-99",
        profileSlug: "chief-of-staff",
        actionType: "git_push",
        summary: "Push release tag",
        resourceTarget: "origin/main",
        riskLevel: "high",
        payloadHash: computeApprovalPayloadHash({
          runId: "r-99",
          profileSlug: "chief-of-staff",
          actionType: "git_push",
          resourceTarget: "origin/main",
          summary: "Push release tag",
        }),
        nonce,
        requestedBy: "chief-of-staff",
        ttlSeconds: 3600,
      });
      store.attachTeamsCardToApproval({
        approvalId: approval.id,
        activityId: "teams-msg-777",
        conversationId: "conv-1",
        serviceUrl: "https://smba.trafficmanager.net/emea/",
      });

      const approveRes = await handler.handleActivity({
        type: "invoke",
        id: "appr-click-1",
        serviceUrl: "https://smba.trafficmanager.net/emea/",
        conversation: { id: "conv-1", tenantId },
        from: { aadObjectId: ownerOid },
        value: {
          action: "h365_approval",
          approvalId: approval.id,
          nonce,
          decision: "approved",
        },
      });
      expect(approveRes.status).toBe(200);
      expect(updatedCards).toHaveLength(1);
      expect(updatedCards[0]?.activityId).toBe("teams-msg-777");
      expect(JSON.stringify(updatedCards[0]?.card)).toContain("Approval Granted");
      expect(buildApprovalDecisionReceiptCard({ ...approval, status: "approved" }).actions).toBeUndefined();
    } finally {
      store.close();
    }
  });
});
