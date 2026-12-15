import { describe, expect, it } from "vitest";
import {
  CreateKanbanBoardBodySchema,
  CreateKanbanTaskBodySchema,
  EditKanbanTaskBodySchema,
  KanbanAttachBodySchema,
  KanbanBatchBodySchema,
  KanbanBoardRenameBodySchema,
  KanbanBoardTransferBodySchema,
  KanbanBoardWorkdirBodySchema,
  KanbanCompleteBodySchema,
  KanbanDispatchBodySchema,
  KanbanGcBodySchema,
  KanbanNotifySubscribeBodySchema,
  KanbanNotifyUnsubscribeBodySchema,
  KanbanPromoteBodySchema,
  KanbanReassignBodySchema,
  KanbanReclaimBodySchema,
  KanbanRequestChangesBodySchema,
  KanbanScheduleBodySchema,
  KanbanSetModelBodySchema,
} from "@hermes365/contracts";

describe("kanban action body schemas (leading-dash guard)", () => {
  it("schedule reason: plain text accepted, flag-like rejected", () => {
    expect(KanbanScheduleBodySchema.safeParse({ reason: "waiting on CI" }).success).toBe(true);
    expect(KanbanScheduleBodySchema.safeParse({ reason: "--provider" }).success).toBe(false);
    expect(KanbanScheduleBodySchema.safeParse({}).success).toBe(true);
  });

  it("request-changes reason: required and dash-guarded", () => {
    expect(KanbanRequestChangesBodySchema.safeParse({ reason: "needs a second look" }).success).toBe(true);
    expect(KanbanRequestChangesBodySchema.safeParse({ reason: "--force" }).success).toBe(false);
    expect(KanbanRequestChangesBodySchema.safeParse({}).success).toBe(false);
  });

  it("promote reason: dash-guarded when present", () => {
    expect(KanbanPromoteBodySchema.safeParse({ reason: "ready now" }).success).toBe(true);
    expect(KanbanPromoteBodySchema.safeParse({ reason: "-x" }).success).toBe(false);
    expect(KanbanPromoteBodySchema.safeParse({}).success).toBe(true);
  });

  it("set-model: model/provider dash-guarded, null model allowed", () => {
    expect(KanbanSetModelBodySchema.safeParse({ model: "gpt-5", provider: "openai" }).success).toBe(true);
    expect(KanbanSetModelBodySchema.safeParse({ model: null }).success).toBe(true);
    expect(KanbanSetModelBodySchema.safeParse({ model: "--provider" }).success).toBe(false);
    expect(KanbanSetModelBodySchema.safeParse({ model: "gpt-5", provider: "-evil" }).success).toBe(false);
  });
});

describe("kanban extended body schemas (deep-dive surface)", () => {
  it("create: rich fields accepted, workspace/enum/dash guards enforced", () => {
    const rich = {
      title: "Ship it",
      body: "Details",
      assignee: "chief-of-staff",
      priority: 10,
      parents: ["t_parent"],
      triage: true,
      workspace: "worktree",
      branch: "wt/thing",
      project: "hanterill",
      tenant: "acme",
      idempotencyKey: "key-1",
      maxRuntime: "30m",
      createdBy: "nicolas",
      skills: ["tdd"],
      maxRetries: 2,
      model: "gpt-5",
      provider: "openai",
      completionContract: "local-only",
      goal: true,
      goalMaxTurns: 5,
      initialStatus: "blocked",
    } as const;
    expect(CreateKanbanTaskBodySchema.safeParse(rich).success).toBe(true);
    expect(CreateKanbanTaskBodySchema.safeParse({ title: "x", workspace: "dir:/tmp/wt" }).success).toBe(true);
    expect(CreateKanbanTaskBodySchema.safeParse({ title: "x", workspace: "worktree:/tmp/wt" }).success).toBe(true);
    expect(CreateKanbanTaskBodySchema.safeParse({ title: "x", workspace: "anywhere" }).success).toBe(false);
    expect(CreateKanbanTaskBodySchema.safeParse({ title: "x", workspace: "dir:" }).success).toBe(false);
    expect(CreateKanbanTaskBodySchema.safeParse({ title: "x", initialStatus: "ready" }).success).toBe(false);
    expect(CreateKanbanTaskBodySchema.safeParse({ title: "x", branch: "-evil" }).success).toBe(false);
    expect(CreateKanbanTaskBodySchema.safeParse({ title: "x", idempotencyKey: "-k" }).success).toBe(false);
    expect(CreateKanbanTaskBodySchema.safeParse({ title: "x", maxRuntime: "-1" }).success).toBe(false);
    expect(CreateKanbanTaskBodySchema.safeParse({ title: "x", model: "-m" }).success).toBe(false);
    expect(CreateKanbanTaskBodySchema.safeParse({ title: "" }).success).toBe(false);
    expect(CreateKanbanTaskBodySchema.safeParse({ title: "x", priority: 1.5 }).success).toBe(false);
    expect(CreateKanbanTaskBodySchema.safeParse({ title: "x", priority: 2_000_000 }).success).toBe(false);
    expect(CreateKanbanTaskBodySchema.safeParse({ title: "x", parents: Array(21).fill("t_1") }).success).toBe(false);
    expect(CreateKanbanTaskBodySchema.safeParse({ title: "x", goalMaxTurns: 0 }).success).toBe(false);
  });

  it("edit metadata must be a JSON object string; complete/batch share it", () => {
    expect(EditKanbanTaskBodySchema.safeParse({ result: "done", summary: "handoff" }).success).toBe(true);
    expect(EditKanbanTaskBodySchema.safeParse({ metadata: '{"changed_files":[]}' }).success).toBe(true);
    expect(EditKanbanTaskBodySchema.safeParse({ metadata: "not json" }).success).toBe(false);
    expect(EditKanbanTaskBodySchema.safeParse({ metadata: "[1,2]" }).success).toBe(false);
    expect(EditKanbanTaskBodySchema.safeParse({ metadata: '"str"' }).success).toBe(false);
    expect(EditKanbanTaskBodySchema.safeParse({ metadata: "42" }).success).toBe(false);
    expect(EditKanbanTaskBodySchema.safeParse({ priority: 3 }).success).toBe(true);
    expect(EditKanbanTaskBodySchema.safeParse({ priority: "high" }).success).toBe(false);

    expect(KanbanCompleteBodySchema.safeParse({ result: "r", force: true }).success).toBe(true);
    expect(KanbanCompleteBodySchema.safeParse({ metadata: "{}" }).success).toBe(true);
    expect(KanbanCompleteBodySchema.safeParse({ metadata: "[]" }).success).toBe(false);
    expect(KanbanBatchBodySchema.safeParse({ action: "archive", taskIds: ["t_1"] }).success).toBe(true);
    expect(KanbanBatchBodySchema.safeParse({ action: "complete", taskIds: ["t_1"], force: true }).success).toBe(true);
    expect(KanbanBatchBodySchema.safeParse({ action: "delete", taskIds: ["t_1"] }).success).toBe(false);
    expect(KanbanBatchBodySchema.safeParse({ action: "archive", taskIds: [] }).success).toBe(false);
  });

  it("reclaim/reassign/attach/dispatch/gc guards", () => {
    expect(KanbanReclaimBodySchema.safeParse({}).success).toBe(true);
    expect(KanbanReclaimBodySchema.safeParse({ reason: "stuck worker" }).success).toBe(true);
    expect(KanbanReclaimBodySchema.safeParse({ reason: "-x" }).success).toBe(false);
    expect(KanbanReassignBodySchema.safeParse({ assignee: "builder", reclaim: true }).success).toBe(true);
    expect(KanbanReassignBodySchema.safeParse({ assignee: "none" }).success).toBe(true);
    expect(KanbanReassignBodySchema.safeParse({}).success).toBe(false);
    expect(KanbanReassignBodySchema.safeParse({ assignee: "b", reason: "-r" }).success).toBe(false);
    expect(KanbanAttachBodySchema.safeParse({ path: "/tmp/f.txt" }).success).toBe(true);
    expect(
      KanbanAttachBodySchema.safeParse({ path: "/tmp/f.txt", name: "f.txt", contentType: "text/plain", author: "me" })
        .success,
    ).toBe(true);
    expect(KanbanAttachBodySchema.safeParse({}).success).toBe(false);
    expect(KanbanDispatchBodySchema.safeParse({ dryRun: true, max: 3, failureLimit: 2 }).success).toBe(true);
    expect(KanbanDispatchBodySchema.safeParse({}).success).toBe(true);
    expect(KanbanDispatchBodySchema.safeParse({ max: -1 }).success).toBe(false);
    expect(KanbanGcBodySchema.safeParse({ eventRetentionDays: 30 }).success).toBe(true);
    expect(KanbanGcBodySchema.safeParse({ logRetentionDays: -5 }).success).toBe(false);
  });

  it("notify subscribe/unsubscribe enum + dash guards", () => {
    expect(KanbanNotifySubscribeBodySchema.safeParse({ platform: "teams", chatId: "c1" }).success).toBe(true);
    expect(
      KanbanNotifySubscribeBodySchema.safeParse({
        platform: "teams",
        chatId: "c1",
        threadId: "t",
        userId: "u",
        userIdAlt: "u2",
        chatType: "group",
        parentChatId: "p",
        guildId: "g",
        notifierProfile: "chief-of-staff",
        deliveryMode: "notify+wake",
      }).success,
    ).toBe(true);
    expect(KanbanNotifySubscribeBodySchema.safeParse({ platform: "-x", chatId: "c1" }).success).toBe(false);
    expect(KanbanNotifySubscribeBodySchema.safeParse({ platform: "teams", chatId: "-c" }).success).toBe(false);
    expect(KanbanNotifySubscribeBodySchema.safeParse({ platform: "teams" }).success).toBe(false);
    expect(
      KanbanNotifySubscribeBodySchema.safeParse({ platform: "teams", chatId: "c", chatType: "room" }).success,
    ).toBe(false);
    expect(
      KanbanNotifySubscribeBodySchema.safeParse({ platform: "teams", chatId: "c", deliveryMode: "loud" }).success,
    ).toBe(false);
    expect(
      KanbanNotifyUnsubscribeBodySchema.safeParse({ platform: "teams", chatId: "c1", threadId: "t" }).success,
    ).toBe(true);
    expect(KanbanNotifyUnsubscribeBodySchema.safeParse({ chatId: "c1" }).success).toBe(false);
  });

  it("board create/rename/workdir/transfer schemas", () => {
    expect(CreateKanbanBoardBodySchema.safeParse({ slug: "new-board" }).success).toBe(true);
    expect(
      CreateKanbanBoardBodySchema.safeParse({
        slug: "b",
        name: "B",
        description: "d",
        icon: "K",
        color: "#123456",
        defaultWorkdir: "/tmp/wt",
      }).success,
    ).toBe(true);
    expect(CreateKanbanBoardBodySchema.safeParse({}).success).toBe(false);
    expect(KanbanBoardRenameBodySchema.safeParse({ name: "Renamed" }).success).toBe(true);
    expect(KanbanBoardRenameBodySchema.safeParse({}).success).toBe(false);
    expect(KanbanBoardWorkdirBodySchema.safeParse({}).success).toBe(true);
    expect(KanbanBoardWorkdirBodySchema.safeParse({ path: "/tmp/wt" }).success).toBe(true);
    expect(KanbanBoardWorkdirBodySchema.safeParse({ path: "C:\\worktrees\\wt" }).success).toBe(true);
    expect(KanbanBoardWorkdirBodySchema.safeParse({ path: "relative/wt" }).success).toBe(false);
    expect(KanbanBoardTransferBodySchema.safeParse({ path: "/tmp/b.tar.gz" }).success).toBe(true);
    expect(KanbanBoardTransferBodySchema.safeParse({ path: "/tmp/b.tar.gz", asSlug: "copy" }).success).toBe(true);
    expect(KanbanBoardTransferBodySchema.safeParse({}).success).toBe(false);
  });
});
