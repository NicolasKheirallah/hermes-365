import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { Hermes365Store } from "@hermes365/persistence";
import {
  assertPathWithinRoot,
  DiscussionOrchestrator,
  HermesCliBridge,
  parseHermesKanbanBoards,
  parseHermesKanbanBoardsJson,
  parseHermesKanbanAssigneesJson,
  parseHermesKanbanTasks,
  parseHermesKanbanTasksJson,
  parseHermesProjectList,
  parseHermesProjectShow,
  PathBoundaryError,
  planIsolatedWorktree,
  ProjectService,
  quoteWindowsShellArgs,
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
    expect(safe).toContain(`hanterill${sep}task-42`);

    expect(() => assertPathWithinRoot("/tmp/hermes365-worktrees", "../../etc/passwd")).toThrow(PathBoundaryError);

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
      expect(first[0]?.id).toBe(second[0]?.id);
      const [firstProject] = first;
      if (!firstProject) throw new Error("expected one imported project");

      svc.upsertProject({
        ...firstProject,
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

  it("watchKanbanBoard streams activity hints per event line and stops idempotently", async () => {
    const dir = mkdtempSync(join(tmpdir(), "h365-watch-"));
    try {
      const script = join(dir, "fake-hermes.mjs");
      writeFileSync(
        script,
        [
          "#!/usr/bin/env node",
          "console.log(\"Watching kanban events (initial board 'default'). Ctrl-C to stop.\");",
          'console.log("[2026-12-15T02:00:00Z] t1 completed (@chief-of-staff)");',
          'console.log("[2026-12-15T02:00:00Z] t1 heartbeat (@builder)");',
          'setTimeout(() => console.log("[2026-12-15T02:00:01Z] t2 blocked (@builder)"), 30);',
          "setInterval(() => {}, 1000);",
          "",
        ].join("\n"),
        { mode: 0o755 },
      );
      // Windows cannot spawn a shebang script (EFTYPE); wrap it in a .bat shim
      // (the bridge spawns .bat/.cmd via a shell on win32).
      let binPath = script;
      if (process.platform === "win32") {
        binPath = join(dir, "fake-hermes.bat");
        writeFileSync(binPath, `@echo off\r\nnode "%~dp0fake-hermes.mjs" %*\r\n`);
      }
      const bridge = new HermesCliBridge({ binPath });
      let activities = 0;
      const exits: Array<Error | undefined> = [];
      const stop = bridge.watchKanbanBoard("default", {
        onActivity: () => {
          activities++;
        },
        onExit: (err) => exits.push(err),
      });
      const until = async (cond: () => boolean) => {
        const deadline = Date.now() + 3_000;
        while (!cond() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
      };
      await until(() => activities >= 2);
      stop();
      stop(); // idempotent
      await until(() => exits.length >= 1);
      // Banner skipped; heartbeat filtered; completed+blocked hinted; exit once.
      expect(activities).toBe(2);
      expect(exits).toHaveLength(1);
      expect(() =>
        bridge.watchKanbanBoard("../escape", { onActivity: () => undefined, onExit: () => undefined }),
      ).toThrow(/Unsafe/);
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("quoteWindowsShellArgs quotes plain args and fails closed on cmd metacharacters", () => {
    expect(quoteWindowsShellArgs(["kanban", "create", "Fix login bug"])).toEqual([
      '"kanban"',
      '"create"',
      '"Fix login bug"',
    ]);
    expect(quoteWindowsShellArgs([])).toEqual([]);
    for (const bad of ["a & b", "a|b", "100%", 'say "hi"', "a>b", "a<b", "line\nbreak", "^(x)"]) {
      expect(() => quoteWindowsShellArgs([bad]), bad).toThrow(/Windows shell shim/);
    }
  });

  it("bridges cron status/runs/incidents/doctor with validated args", async () => {
    const calls: Array<{ bin: string; args: string[] }> = [];
    const bridge = new HermesCliBridge({
      runner: async (bin, args) => {
        calls.push({ bin, args });
        return { stdout: "out", stderr: "" };
      },
    });
    await bridge.cronStatus();
    await bridge.cronRuns({ jobId: "job-1", limit: 9999 });
    await bridge.cronRuns();
    await bridge.cronIncidents("detected");
    await bridge.cronDoctor();
    expect(calls).toEqual([
      { bin: "hermes", args: ["cron", "status"] },
      { bin: "hermes", args: ["cron", "runs", "job-1", "--limit", "500"] },
      { bin: "hermes", args: ["cron", "runs", "--limit", "50"] },
      { bin: "hermes", args: ["cron", "incidents", "list", "--state", "detected"] },
      { bin: "hermes", args: ["cron", "doctor"] },
    ]);
    await expect(bridge.cronIncidents("bogus")).rejects.toThrow(/Invalid cron incident state/);
    await expect(bridge.cronRuns({ jobId: "../escape" })).rejects.toThrow(/Unsafe/);
  });

  it("bridges swarm with required verifier/synthesizer and worker cards", async () => {
    const calls: Array<{ bin: string; args: string[] }> = [];
    const bridge = new HermesCliBridge({
      runner: async (bin, args) => {
        calls.push({ bin, args });
        return { stdout: '{"ok":true}', stderr: "" };
      },
    });
    await bridge.launchKanbanSwarm({
      boardSlug: "default",
      goal: "Ship the thing",
      verifier: "qa-bot",
      synthesizer: "chief-of-staff",
      workers: [
        { profile: "builder", title: "API layer", skills: ["tdd", "api-design"] },
        { profile: "docs-writer", title: "Docs" },
      ],
      tenant: "acme",
      priority: 5,
      createdBy: "chief-of-staff",
      idempotencyKey: "swarm-1",
    });
    expect(calls).toEqual([
      {
        bin: "hermes",
        args: [
          "kanban",
          "--board",
          "default",
          "swarm",
          "Ship the thing",
          "--worker",
          "builder:API layer:tdd,api-design",
          "--worker",
          "docs-writer:Docs",
          "--verifier",
          "qa-bot",
          "--synthesizer",
          "chief-of-staff",
          "--tenant",
          "acme",
          "--priority",
          "5",
          "--created-by",
          "chief-of-staff",
          "--idempotency-key",
          "swarm-1",
          "--json",
        ],
      },
    ]);
    await expect(
      bridge.launchKanbanSwarm({
        boardSlug: "default",
        goal: "g",
        verifier: "../escape",
        synthesizer: "chief-of-staff",
      }),
    ).rejects.toThrow(/Unsafe/);
  });

  it("bridges Hermes project writes (create/folders/rename/bind-board/archive)", async () => {
    const calls: Array<{ bin: string; args: string[] }> = [];
    const bridge = new HermesCliBridge({
      runner: async (bin, args) => {
        calls.push({ bin, args });
        return { stdout: "ok", stderr: "" };
      },
    });
    await bridge.createHermesProject({
      name: "Atlas",
      slug: "atlas",
      folders: ["/repos/atlas"],
      primary: "/repos/atlas",
      description: "Atlas work",
      board: "atlas-board",
      use: true,
    });
    await bridge.addProjectFolder("atlas", "/repos/atlas-docs", { label: "docs", primary: true });
    await bridge.removeProjectFolder("atlas", "/repos/atlas-docs");
    await bridge.renameHermesProject("atlas", "Atlas 2");
    await bridge.setProjectPrimary("atlas", "/repos/atlas");
    await bridge.useHermesProject("atlas");
    await bridge.archiveHermesProject("atlas");
    await bridge.restoreHermesProject("atlas");
    await bridge.bindProjectBoard("atlas", "atlas-board");
    await bridge.bindProjectBoard("atlas", null);
    await bridge.listProjects({ all: true });
    expect(calls.map((c) => c.args)).toEqual([
      [
        "project",
        "create",
        "Atlas",
        "/repos/atlas",
        "--slug",
        "atlas",
        "--primary",
        "/repos/atlas",
        "--description",
        "Atlas work",
        "--board",
        "atlas-board",
        "--use",
      ],
      ["project", "add-folder", "atlas", "/repos/atlas-docs", "--label", "docs", "--primary"],
      ["project", "remove-folder", "atlas", "/repos/atlas-docs"],
      ["project", "rename", "atlas", "Atlas 2"],
      ["project", "set-primary", "atlas", "/repos/atlas"],
      ["project", "use", "atlas"],
      ["project", "archive", "atlas"],
      ["project", "restore", "atlas"],
      ["project", "bind-board", "atlas", "atlas-board"],
      ["project", "bind-board", "atlas"],
      ["project", "list", "--all"],
    ]);
    await expect(bridge.bindProjectBoard("../escape", "board")).rejects.toThrow(/Unsafe/);
  });

  it("bridges worktree list --repo/--json, prune (dry-run default), and restore", async () => {
    const calls: Array<{ bin: string; args: string[] }> = [];
    const bridge = new HermesCliBridge({
      runner: async (bin, args) => {
        calls.push({ bin, args });
        return { stdout: "{}", stderr: "" };
      },
    });
    await bridge.listWorktrees({ repo: "/repos/atlas", json: true, olderThanDays: 30 });
    await bridge.pruneWorktrees({ repo: "/repos/atlas", json: true });
    await bridge.pruneWorktrees({ repo: "/repos/atlas", dryRun: false, treesOnly: true });
    await bridge.restoreWorktree({ name: "t_1", path: "/repos/atlas/.worktrees/t_1", repo: "/repos/atlas" });
    expect(calls.map((c) => c.args)).toEqual([
      ["worktree", "list", "--repo", "/repos/atlas", "--json", "--older-than", "30"],
      ["worktree", "prune", "--repo", "/repos/atlas", "--json", "--dry-run"],
      ["worktree", "prune", "--repo", "/repos/atlas", "--trees-only"],
      ["worktree", "restore", "t_1", "--path", "/repos/atlas/.worktrees/t_1", "--repo", "/repos/atlas"],
    ]);
  });

  it("bridges cron cancel/notepad/incident-ack and tolerant diagnostics verdicts", async () => {
    const calls: Array<{ bin: string; args: string[] }> = [];
    let failWithVerdict = false;
    const bridge = new HermesCliBridge({
      runner: async (bin, args) => {
        calls.push({ bin, args });
        if (failWithVerdict) {
          const err = new Error("exit 2") as Error & { stdout?: string; code?: number };
          err.stdout = '{"verdict":"ask"}';
          err.code = 2;
          throw err;
        }
        return { stdout: "out", stderr: "" };
      },
    });
    await bridge.cronList({ all: true });
    await bridge.cronCancel("job-1", { reason: "manual stop" });
    await bridge.cronAcknowledgeIncident("inc-1");
    await bridge.cronNotepad({ jobId: "job-1", action: "set", key: "k", value: "v" });
    await bridge.cronNotepad({ jobId: "job-1", action: "list" });
    await bridge.usageQuota({ provider: "nous" });
    await bridge.gatewayEnsure();
    failWithVerdict = true;
    const verdict = await bridge.approvalsTest({ command: "rm -rf build" });
    expect(verdict.exitCode).toBe(2);
    expect(verdict.stdout).toContain("ask");
    expect(calls.map((c) => c.args)).toEqual([
      ["cron", "list", "--all"],
      ["cron", "cancel", "job-1", "--reason=manual stop"],
      ["cron", "incidents", "ack", "inc-1"],
      ["cron", "notepad", "job-1", "set", "k", "v"],
      ["cron", "notepad", "job-1", "list"],
      ["usage", "--json", "--provider", "nous"],
      ["gateway", "ensure", "--json"],
      ["approvals", "test", "--json", "--", "rm", "-rf", "build"],
    ]);
  });

  it("parses boards --json project bindings and project show ids", () => {
    const boards = parseHermesKanbanBoardsJson(
      JSON.stringify([
        { slug: "default", name: "Hanterill board", project_id: "p_98ffc62a", is_current: true, counts: { todo: 9 } },
        { slug: "side", name: "Side", project_id: null, is_current: false, counts: {} },
      ]),
    );
    expect(boards).toHaveLength(2);
    expect(boards?.[0]?.projectId).toBe("p_98ffc62a");
    expect(boards?.[0]?.current).toBe(true);
    expect(boards?.[1]?.projectId).toBeNull();
    expect(parseHermesKanbanBoardsJson("not json")).toBeNull();

    expect(parseHermesProjectShow("hanterill  [p_98ffc62a]\n  name: Hanterill", "hanterill").projectId).toBe(
      "p_98ffc62a",
    );
    expect(parseHermesProjectShow("no id here", "x").projectId).toBeNull();
  });

  it("parses real CLI list lines: strips status icons from ids, normalizes running", () => {
    // Real `hermes kanban list` output prefixes each line with the column
    // icon glyph; without stripping, ids come back as "✓ t_…" and every
    // per-task action is rejected as an unsafe identifier.
    const stdout = [
      "✓ t_done1  done      hanterill-lead  Finished thing",
      "◻ t_todo1  todo      -               Queued thing",
      "● t_run1   running   builder         Working thing",
      "◇ t_tri1   triage    (unassigned)    Rough idea",
      "⏱ t_sch1  scheduled  planner         Later thing",
      "⊘ t_blk1   blocked   builder         Stuck thing",
      "◎ t_rev1   review    reviewer        Check me",
      "▶ t_rdy1   ready     builder         Ready thing",
      "  t_old1   in_progress  builder       Legacy spelling",
    ].join("\n");
    const tasks = parseHermesKanbanTasks(stdout, "default");
    expect(tasks.map((t) => t.id)).toEqual([
      "t_done1",
      "t_todo1",
      "t_run1",
      "t_tri1",
      "t_sch1",
      "t_blk1",
      "t_rev1",
      "t_rdy1",
      "t_old1",
    ]);
    expect(tasks.map((t) => t.status)).toEqual([
      "done",
      "todo",
      "running",
      "triage",
      "scheduled",
      "blocked",
      "review",
      "ready",
      "running",
    ]);
    expect(tasks[1]?.assignee).toBeNull();
    expect(tasks[3]?.assignee).toBeNull();
    expect(tasks[0]?.title).toBe("Finished thing");
    expect(tasks[0]?.boardSlug).toBe("default");
  });

  it("createKanbanTask forwards body/assignee/priority in = forms", async () => {
    const calls: string[][] = [];
    const bridge = new HermesCliBridge({
      runner: async (_bin, args) => {
        calls.push([...args]);
        return { stdout: "created", stderr: "" };
      },
    });
    await bridge.createKanbanTask({
      boardSlug: "default",
      title: "Ship it",
      body: "-leading dash body",
      assignee: "chief-of-staff",
      priority: 10,
    });
    expect(calls).toEqual([
      [
        "kanban",
        "--board",
        "default",
        "create",
        "Ship it",
        "--body=-leading dash body",
        "--assignee=chief-of-staff",
        "--priority=10",
      ],
    ]);

    // Priority 0 is meaningful (explicit Normal) and must not be dropped.
    calls.length = 0;
    await bridge.createKanbanTask({ boardSlug: "default", title: "Plain", priority: 0 });
    expect(calls[0]).toContain("--priority=0");
  });

  it("parses kanban list --json and assignees --json structured payloads", () => {
    const tasks = parseHermesKanbanTasksJson(
      JSON.stringify([
        {
          id: "t_1",
          title: "Structured",
          body: "Details here",
          status: "running",
          assignee: "builder",
          priority: 10,
          result: null,
          workspace_kind: "worktree",
          workspace_path: "/tmp/wt",
          skills: ["tdd"],
          created_at: 123,
        },
        { id: "t_2", title: "Legacy status", status: "in_progress", assignee: null },
        { not: "a task" },
      ]),
      "default",
    );
    expect(tasks).toHaveLength(2);
    expect(tasks?.[0]).toMatchObject({
      id: "t_1",
      body: "Details here",
      priority: 10,
      workspaceKind: "worktree",
      skills: ["tdd"],
      createdAt: 123,
    });
    expect(tasks?.[1]?.status).toBe("running");
    expect(parseHermesKanbanTasksJson("not json", "default")).toBeNull();
    expect(parseHermesKanbanTasksJson("{}", "default")).toBeNull();

    const assignees = parseHermesKanbanAssigneesJson(
      JSON.stringify([{ name: "builder", on_disk: true, counts: { done: 3, todo: 1 } }]),
    );
    expect(assignees).toEqual([{ name: "builder", onDisk: true, counts: { done: 3, todo: 1 } }]);
    expect(parseHermesKanbanAssigneesJson("nope")).toBeNull();
  });

  it("forwards extended create/complete/reclaim/reassign/notify/board commands to the CLI", async () => {
    const calls: string[][] = [];
    const bridge = new HermesCliBridge({
      runner: async (_bin, args) => {
        calls.push([...args]);
        return { stdout: "{}", stderr: "" };
      },
    });

    await bridge.createKanbanTask({
      boardSlug: "default",
      title: "Rich",
      parents: ["t_parent"],
      triage: true,
      workspace: "worktree",
      goal: true,
      goalMaxTurns: 5,
      skills: ["tdd"],
      model: "gpt-x",
    });
    expect(calls.at(-1)).toEqual(
      expect.arrayContaining([
        "--parent=t_parent",
        "--triage",
        "--workspace=worktree",
        "--goal",
        "--goal-max-turns=5",
        "--skill=tdd",
        "--model=gpt-x",
      ]),
    );

    await bridge.completeKanbanTasks("default", ["t_1", "t_2"], { result: "done it", force: true });
    expect(calls.at(-1)).toEqual([
      "kanban",
      "--board",
      "default",
      "complete",
      "--result=done it",
      "--force",
      "t_1",
      "t_2",
    ]);

    await bridge.archiveKanbanTasks("default", ["t_1", "t_2"]);
    expect(calls.at(-1)).toEqual(["kanban", "--board", "default", "archive", "t_1", "t_2"]);

    await bridge.reclaimKanbanTask("default", "t_1", "stuck");
    expect(calls.at(-1)).toEqual(["kanban", "--board", "default", "reclaim", "--reason=stuck", "t_1"]);

    await bridge.reassignKanbanTask("default", "t_1", "builder", { reclaim: true, reason: "handoff" });
    expect(calls.at(-1)).toEqual([
      "kanban",
      "--board",
      "default",
      "reassign",
      "--reclaim",
      "--reason=handoff",
      "t_1",
      "builder",
    ]);

    await bridge.dispatchKanbanBoard("default", { dryRun: true, max: 3 });
    expect(calls.at(-1)).toEqual(expect.arrayContaining(["dispatch", "--json", "--dry-run", "--max=3"]));

    await bridge.subscribeKanbanNotify("default", "t_1", { platform: "teams", chatId: "chat-1" });
    expect(calls.at(-1)).toEqual(
      expect.arrayContaining(["notify-subscribe", "--platform=teams", "--chat-id=chat-1", "t_1"]),
    );

    await bridge.createKanbanBoard("new-board", { name: "New Board" });
    expect(calls.at(-1)).toEqual(["kanban", "boards", "create", "new-board", "--name=New Board"]);

    await bridge.renameKanbanBoard("new-board", "Renamed");
    expect(calls.at(-1)).toEqual(["kanban", "boards", "rename", "new-board", "Renamed"]);

    await bridge.archiveKanbanBoard("new-board");
    expect(calls.at(-1)).toEqual(["kanban", "boards", "rm", "new-board"]);

    await bridge.getKanbanTaskLog("default", "t_1", 2048);
    expect(calls.at(-1)).toEqual(["kanban", "--board", "default", "log", "--tail=2048", "t_1"]);

    await bridge.gcKanbanBoard("default", { eventRetentionDays: 7 });
    expect(calls.at(-1)).toEqual(["kanban", "--board", "default", "gc", "--event-retention-days=7"]);

    await bridge.exportKanbanBoard("default", "/tmp/board.tar.gz");
    expect(calls.at(-1)).toEqual(["kanban", "boards", "export", "default", "-o", "/tmp/board.tar.gz"]);

    await bridge.importKanbanBoard("/tmp/board.tar.gz", "imported-board");
    expect(calls.at(-1)).toEqual(["kanban", "boards", "import", "--as=imported-board", "/tmp/board.tar.gz"]);

    // Hermes "no log yet" arrives on stderr with a non-zero exit; the bridge
    // surfaces it as output rather than failing the request.
    const noLogBridge = new HermesCliBridge({
      runner: async () => {
        const err = new Error("Command failed") as Error & { stdout: string; stderr: string };
        err.stdout = "";
        err.stderr = "(no log for t_1 — task may not have spawned yet)";
        throw err;
      },
    });
    await expect(noLogBridge.getKanbanTaskLog("default", "t_1")).resolves.toEqual({
      stdout: "(no log for t_1 — task may not have spawned yet)",
    });
  });

  it("dispatch/repair never re-run after a successful run with unparseable stdout (ARCH-3)", async () => {
    const calls: string[][] = [];
    const bridge = new HermesCliBridge({
      runner: async (_bin, args) => {
        calls.push([...args]);
        return { stdout: "not json at all", stderr: "" };
      },
    });
    await expect(bridge.dispatchKanbanBoard("default")).resolves.toEqual({ raw: "not json at all" });
    expect(calls).toHaveLength(1);
    calls.length = 0;
    await expect(bridge.repairKanbanBoard("default")).resolves.toEqual({ raw: "not json at all" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("repair");
  });

  it("dispatch falls back to the text variant only when the --json run itself fails", async () => {
    const calls: string[][] = [];
    const bridge = new HermesCliBridge({
      runner: async (_bin, args) => {
        calls.push([...args]);
        if (args.includes("--json")) throw new Error("unknown flag --json");
        return { stdout: "dispatched (text)", stderr: "" };
      },
    });
    await expect(bridge.dispatchKanbanBoard("default")).resolves.toEqual({ raw: "dispatched (text)" });
    expect(calls).toHaveLength(2);
    expect(calls[1]).not.toContain("--json");
  });

  it("mutating dispatch does not fall back after a post-side-effect failure (ARCH-3 residual)", async () => {
    const calls: string[][] = [];
    const bridge = new HermesCliBridge({
      runner: async (_bin, args) => {
        calls.push([...args]);
        const err = new Error("worker spawn failed mid-dispatch") as Error & { code: number };
        err.code = 1;
        throw err;
      },
    });
    await expect(bridge.dispatchKanbanBoard("default")).rejects.toThrow("worker spawn failed mid-dispatch");
    expect(calls).toHaveLength(1);
  });

  it("import resolves Hermes-bound boards and leaves unbound projects unbound", async () => {
    const store = new Hermes365Store(":memory:");
    try {
      const bridge = new HermesCliBridge({
        runner: async (_bin, args) => {
          if (args[0] === "project" && args[1] === "list") {
            return {
              stdout: "  hanterill  Hanterill  [2 folder(s)]\n  other-proj  Other Proj  [1 folder(s)]\n",
              stderr: "",
            };
          }
          if (args[0] === "project" && args[1] === "show") {
            const slug = String(args[2]);
            return { stdout: `${slug}  [${slug === "hanterill" ? "p_1" : "p_2"}]\n  name: ${slug}`, stderr: "" };
          }
          if (args[0] === "kanban" && args.includes("--json")) {
            return {
              stdout: JSON.stringify([
                { slug: "default", name: "Hanterill board", project_id: "p_1", is_current: true, counts: { todo: 9 } },
              ]),
              stderr: "",
            };
          }
          return { stdout: "", stderr: "" };
        },
      });
      const svc = new ProjectService(store, bridge);

      const first = await svc.importFromHermes();
      const hanterill = first.find((p) => p.slug === "hanterill");
      const other = first.find((p) => p.slug === "other-proj");
      expect(hanterill?.hermesKanbanBoard).toBe("default");
      // The bug: unbound projects must not silently share the default board.
      expect(other?.hermesKanbanBoard).toBeNull();

      // A manually chosen board survives re-import; a legacy stored
      // "default" on an unbound project is dropped to null.
      if (!other) throw new Error("expected imported other-proj");
      svc.upsertProject({ ...other, hermesKanbanBoard: "custom-board" });
      const second = await svc.importFromHermes();
      expect(second.find((p) => p.slug === "other-proj")?.hermesKanbanBoard).toBe("custom-board");
      expect(second.find((p) => p.slug === "other-proj")?.id).toBe(other.id);
    } finally {
      store.close();
    }
  });
});
