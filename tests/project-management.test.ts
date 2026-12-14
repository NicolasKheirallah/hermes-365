import { describe, expect, it } from "vitest";
import { Hermes365Store } from "@hermes365/persistence";
import {
  assertPathWithinRoot,
  DiscussionOrchestrator,
  HermesCliBridge,
  parseHermesKanbanBoards,
  parseHermesProjectList,
  PathBoundaryError,
  planIsolatedWorktree,
  ProjectService,
} from "@hermes365/project-management";
import type { HermesGatewayClient } from "@hermes365/hermes-client";
import type { RunEvent } from "@hermes365/contracts";

describe("@hermes365/project-management", () => {
  it("parses real Hermes v0.23.1 project list and kanban board outputs", () => {
    const projectOutput = [
      "  hanterill                Hanterill  [2 folder(s)]",
      "  access-webpart           Access webpart  [1 folder(s)]",
      "* react-world-offices      react-world-offices  [1 folder(s)]",
    ].join("\n");

    const projects = parseHermesProjectList(projectOutput);
    expect(projects).toHaveLength(3);
    expect(projects[0]).toEqual({
      active: false,
      slug: "hanterill",
      name: "Hanterill",
      folderCount: 2,
    });
    expect(projects[2]?.active).toBe(true);

    const boardOutput = [
      "    SLUG                      NAME                          COUNTS",
      "●   default                   Hanterill board               blocked=5, done=111, scheduled=3, todo=9",
      "",
      "Current board: default",
    ].join("\n");

    const boards = parseHermesKanbanBoards(boardOutput);
    expect(boards).toHaveLength(1);
    expect(boards[0]?.slug).toBe("default");
    expect(boards[0]?.current).toBe(true);
    expect(boards[0]?.counts.done).toBe(111);
  });

  it("enforces path traversal boundaries and plans isolated Git worktrees", () => {
    const safe = assertPathWithinRoot("/tmp/hermes365-worktrees", "hanterill/task-42");
    expect(safe).toContain("hanterill/task-42");

    expect(() =>
      assertPathWithinRoot("/tmp/hermes365-worktrees", "../../etc/passwd")
    ).toThrow(PathBoundaryError);

    const plan = planIsolatedWorktree({
      worktreesRoot: "/tmp/hermes365-worktrees",
      projectSlug: "hanterill",
      taskId: "task-42",
    });
    expect(plan.isolated).toBe(true);
    expect(plan.branchName).toBe("h365/hanterill/task-42");
  });

  it("imports Hermes projects idempotently and resolves Teams channel isolation", async () => {
    const store = new Hermes365Store(":memory:");
    try {
      const bridge = new HermesCliBridge({
        runner: async () => ({
          stdout: "  hanterill  Hanterill  [2 folder(s)]\n",
          stderr: "",
        }),
      });
      const svc = new ProjectService(store, bridge);

      const first = await svc.importFromHermes();
      const second = await svc.importFromHermes();
      expect(first).toHaveLength(1);
      expect(second).toHaveLength(1);
      expect(first[0]!.id).toBe(second[0]!.id);

      svc.upsertProject({
        ...first[0]!,
        teamsChannelId: "19:chan-hanterill@thread.tacv2",
      });

      const resolved = svc.resolveByTeamsChannel("19:chan-hanterill@thread.tacv2");
      expect(resolved?.slug).toBe("hanterill");
      expect(svc.resolveByTeamsChannel("19:other-channel@thread.tacv2")).toBeNull();
    } finally {
      store.close();
    }
  });

  it("runs a bounded multi-agent discussion with synthesis and sanitization", async () => {
    let runCounter = 0;
    const mockClient = {
      async createRun(input: { profileSlug: string }) {
        runCounter += 1;
        return {
          runId: `disc-run-${runCounter}`,
          profileSlug: input.profileSlug,
          status: "running" as const,
          sessionId: null,
          outputText: null,
          error: null,
          startedAt: new Date().toISOString(),
          completedAt: null,
        };
      },
      async *streamRunEvents(profileSlug: string, runId: string): AsyncGenerator<RunEvent> {
        yield {
          type: "completed",
          runId,
          outputText: `<think>internal</think>Perspective from ${profileSlug}`,
          timestamp: new Date().toISOString(),
        };
      },
    } as unknown as HermesGatewayClient;

    const orch = new DiscussionOrchestrator(mockClient);
    const result = await orch.runDiscussion({
      discussionId: "disc-1",
      projectId: "proj-1",
      topic: "Should we use Tailscale Funnel or Cloudflare Tunnel?",
      participants: ["architecture-writer", "hanterill-qa-engineer"],
      rounds: 1,
      synthesizerSlug: "chief-of-staff",
    });

    expect(result.turns).toHaveLength(2);
    expect(result.turns[0]?.text).toBe("Perspective from architecture-writer");
    expect(result.turns[1]?.text).toBe("Perspective from hanterill-qa-engineer");
    expect(result.synthesis).toBe("Perspective from chief-of-staff");
    expect(result.synthesis).not.toContain("internal");
  });
});
