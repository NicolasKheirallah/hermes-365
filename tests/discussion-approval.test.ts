import { describe, expect, it } from "vitest";
import { DiscussionOrchestrator } from "@hermes365/project-management";
import type { HermesGatewayClient } from "@hermes365/hermes-client";
import type { RunEvent } from "@hermes365/contracts";

const ts = () => new Date().toISOString();

/**
 * Fake Hermes client: createRun calls are counted in order and each run's
 * stream replays the event list queued for that call index. Event factories
 * receive the runId so approval events carry the run they belong to.
 */
function fakeClient(scenarios: Array<(runId: string) => RunEvent[]>) {
  let runCounter = 0;
  const createdRuns: string[] = [];
  const client = {
    async createRun(input: { profileSlug: string }) {
      runCounter += 1;
      const runId = `disc-run-${runCounter}`;
      createdRuns.push(`${input.profileSlug}:${runId}`);
      return {
        runId,
        profileSlug: input.profileSlug,
        status: "running" as const,
        sessionId: null,
        outputText: null,
        error: null,
        startedAt: ts(),
        completedAt: null,
      };
    },
    async *streamRunEvents(_profileSlug: string, runId: string): AsyncGenerator<RunEvent> {
      const index = Number(runId.replace("disc-run-", "")) - 1;
      const events = scenarios[index]?.(runId) ?? [];
      for (const evt of events) yield evt;
    },
  } as unknown as HermesGatewayClient;
  return { client, createdRuns, runCount: () => runCounter };
}

const completed = (runId: string, outputText: string): RunEvent => ({
  type: "completed",
  runId,
  outputText,
  timestamp: ts(),
});

describe("DiscussionOrchestrator approval surfacing", () => {
  it("fires onApprovalRequired once with mapped fields and preserves synthesis-skip", async () => {
    const { client, runCount } = fakeClient([
      // Participant 1: delta, then approval_required, then the stream ends.
      (runId) => [
        { type: "delta", runId, text: "I can push this branch. ", timestamp: ts() },
        {
          type: "approval_required",
          runId,
          approvalId: "appr-disc-1",
          actionType: "git_push",
          summary: "Push to origin/main",
          resourceTarget: "origin/main",
          riskLevel: "high",
          timestamp: ts(),
        },
      ],
    ]);
    const orch = new DiscussionOrchestrator(client);
    const infos: unknown[] = [];

    const result = await orch.runDiscussion({
      discussionId: "disc-appr-1",
      projectId: "proj-1",
      topic: "Ship the release",
      participants: ["builder", "reviewer"],
      rounds: 1,
      synthesizerSlug: "chief-of-staff",
      onApprovalRequired: (info) => infos.push(info),
    });

    expect(infos).toEqual([
      {
        profileSlug: "builder",
        runId: "disc-run-1",
        approvalId: "appr-disc-1",
        actionType: "git_push",
        summary: "Push to origin/main",
        resourceTarget: "origin/main",
        riskLevel: "high",
      },
    ]);
    // Synthesis-skip behavior and stop-at-approval semantics are preserved:
    // no second participant turn and no synthesizer run were started.
    expect(result.awaitingApproval).toBe(true);
    expect(result.synthesis).toContain("Synthesis skipped");
    expect(result.turns).toHaveLength(1);
    expect(result.turns[0]?.text).toContain("Awaiting approval");
    expect(runCount()).toBe(1);
  });

  it("treats a missing approvalId gracefully (empty string) and still completes", async () => {
    const { client } = fakeClient([
      // Participant 1: approval_required with NO approvalId (gateway mapping
      // yields ""), then the run completes anyway.
      (runId) =>
        [
          { type: "delta", runId, text: "Checking gates. ", timestamp: ts() },
          {
            type: "approval_required",
            runId,
            actionType: "shell_exec",
            summary: "Run migration",
            resourceTarget: "database:prod",
            riskLevel: "critical",
            timestamp: ts(),
          },
          completed(runId, "Migration plan looks safe"),
        ] as unknown as RunEvent[],
      (runId) => [completed(runId, "Reviewer perspective")],
      (runId) => [completed(runId, "Executive synthesis")],
    ]);
    const orch = new DiscussionOrchestrator(client);
    const infos: Array<{ approvalId: string; runId: string; riskLevel: string }> = [];

    const result = await orch.runDiscussion({
      discussionId: "disc-appr-2",
      projectId: "proj-1",
      topic: "Run the migration",
      participants: ["builder", "reviewer"],
      rounds: 1,
      synthesizerSlug: "chief-of-staff",
      onApprovalRequired: (info) => infos.push(info),
    });

    expect(infos).toHaveLength(1);
    expect(infos[0]?.approvalId).toBe("");
    expect(infos[0]?.runId).toBe("disc-run-1");
    expect(infos[0]?.riskLevel).toBe("critical");
    expect(result.turns).toHaveLength(2);
    expect(result.synthesis).toBe("Executive synthesis");
    expect(result.awaitingApproval).toBeUndefined();
  });

  it("does not abort the discussion when the callback itself throws", async () => {
    const { client } = fakeClient([
      (runId) => [
        {
          type: "approval_required",
          runId,
          approvalId: "appr-disc-3",
          actionType: "git_push",
          summary: "Push",
          resourceTarget: "origin/main",
          riskLevel: "medium",
          timestamp: ts(),
        },
      ],
    ]);
    const orch = new DiscussionOrchestrator(client);

    const result = await orch.runDiscussion({
      discussionId: "disc-appr-3",
      projectId: "proj-1",
      topic: "Ship it",
      participants: ["builder", "reviewer"],
      rounds: 1,
      onApprovalRequired: () => {
        throw new Error("downstream approval-row creation failed");
      },
    });

    expect(result.awaitingApproval).toBe(true);
    expect(result.synthesis).toContain("Synthesis skipped");
  });
});
