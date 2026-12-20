import { execFile } from "node:child_process";
import { HermesGatewayAdminBridge } from "./gateway-admin.js";
import { HermesKanbanWatchBridge } from "./kanban-watch.js";
import { KanbanOpsBridge } from "./kanban-ops.js";
import {
  parseHermesKanbanAssigneesJson,
  parseHermesKanbanBoards,
  parseHermesKanbanBoardsJson,
  parseHermesKanbanTasks,
  parseHermesKanbanTasksJson,
} from "./parsers.js";
import { HermesWorktreeBridge } from "./worktree-ops.js";
import { assertNoLeadingDash, assertSafeSlug } from "./guards.js";
import { needsWindowsShell, quoteWindowsShellArgs } from "./shell-spawn.js";

export {
  parseHermesKanbanAssigneesJson,
  parseHermesKanbanBoards,
  parseHermesKanbanBoardsJson,
  parseHermesKanbanTasks,
  parseHermesKanbanTasksJson,
};
export { quoteWindowsShellArgs } from "./shell-spawn.js";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type CommandRunner = (
  bin: string,
  args: string[],
  opts?: { timeoutMs?: number },
) => Promise<{ stdout: string; stderr: string }>;

export interface HermesProjectSummary {
  slug: string;
  name: string;
  folderCount: number;
  active: boolean;
}

export interface HermesKanbanBoardSummary {
  slug: string;
  name: string;
  counts: Record<string, number>;
  current: boolean;
  /** Hermes project id this board is bound to (board.project_id), if any. */
  projectId: string | null;
}

export interface HermesProjectShow {
  slug: string;
  /** Hermes project id ([p_…] in `project show` output), if parseable. */
  projectId: string | null;
}

export interface HermesKanbanTask {
  id: string;
  title: string;
  status: string;
  assignee: string | null;
  boardSlug: string;
  /** Structured fields populated by `kanban list --json` (absent on the text fallback). */
  body?: string;
  priority?: number;
  createdAt?: number;
  startedAt?: number | null;
  completedAt?: number | null;
  result?: string | null;
  lastFailureError?: string | null;
  workspaceKind?: string | null;
  workspacePath?: string | null;
  branchName?: string | null;
  modelOverride?: string | null;
  providerOverride?: string | null;
  skills?: string[];
  createdBy?: string | null;
  sessionId?: string | null;
  tenant?: string | null;
  maxRuntimeSeconds?: number | null;
  maxRetries?: number | null;
  projectId?: string | null;
  completionContract?: string | null;
}

export interface HermesKanbanAssignee {
  name: string;
  onDisk: boolean;
  counts: Record<string, number>;
}

export class HermesCliBridge {
  private readonly binPath: string;
  private readonly runner: CommandRunner;
  private readonly kanbanOps: KanbanOpsBridge;
  private readonly kanbanWatch: HermesKanbanWatchBridge;
  private readonly gatewayAdmin: HermesGatewayAdminBridge;
  private readonly worktreeOps: HermesWorktreeBridge;

  constructor(options?: { binPath?: string; runner?: CommandRunner }) {
    this.binPath = options?.binPath ?? "hermes";
    this.runner =
      options?.runner ??
      (async (bin, args, opts) => {
        const useShell = needsWindowsShell(bin);
        const { stdout, stderr } = await execFileAsync(bin, useShell ? quoteWindowsShellArgs(args) : args, {
          timeout: opts?.timeoutMs ?? 15_000,
          maxBuffer: 2 * 1024 * 1024,
          shell: useShell,
        });
        return { stdout, stderr };
      });
    this.kanbanOps = new KanbanOpsBridge(this.binPath, this.runner);
    this.completeKanbanTasks = this.kanbanOps.completeKanbanTasks.bind(this.kanbanOps);
    this.archiveKanbanTasks = this.kanbanOps.archiveKanbanTasks.bind(this.kanbanOps);
    this.reclaimKanbanTask = this.kanbanOps.reclaimKanbanTask.bind(this.kanbanOps);
    this.reassignKanbanTask = this.kanbanOps.reassignKanbanTask.bind(this.kanbanOps);
    this.listKanbanAssignees = this.kanbanOps.listKanbanAssignees.bind(this.kanbanOps);
    this.getKanbanDiagnostics = this.kanbanOps.getKanbanDiagnostics.bind(this.kanbanOps);
    this.attachKanbanTask = this.kanbanOps.attachKanbanTask.bind(this.kanbanOps);
    this.listKanbanAttachments = this.kanbanOps.listKanbanAttachments.bind(this.kanbanOps);
    this.removeKanbanAttachment = this.kanbanOps.removeKanbanAttachment.bind(this.kanbanOps);
    this.getKanbanTaskLog = this.kanbanOps.getKanbanTaskLog.bind(this.kanbanOps);
    this.getKanbanTaskRuns = this.kanbanOps.getKanbanTaskRuns.bind(this.kanbanOps);
    this.getKanbanTaskContext = this.kanbanOps.getKanbanTaskContext.bind(this.kanbanOps);
    this.showKanbanTaskJson = this.kanbanOps.showKanbanTaskJson.bind(this.kanbanOps);
    this.dispatchKanbanBoard = this.kanbanOps.dispatchKanbanBoard.bind(this.kanbanOps);
    this.subscribeKanbanNotify = this.kanbanOps.subscribeKanbanNotify.bind(this.kanbanOps);
    this.listKanbanNotify = this.kanbanOps.listKanbanNotify.bind(this.kanbanOps);
    this.unsubscribeKanbanNotify = this.kanbanOps.unsubscribeKanbanNotify.bind(this.kanbanOps);
    this.createKanbanBoard = this.kanbanOps.createKanbanBoard.bind(this.kanbanOps);
    this.renameKanbanBoard = this.kanbanOps.renameKanbanBoard.bind(this.kanbanOps);
    this.setKanbanBoardWorkdir = this.kanbanOps.setKanbanBoardWorkdir.bind(this.kanbanOps);
    this.archiveKanbanBoard = this.kanbanOps.archiveKanbanBoard.bind(this.kanbanOps);
    this.exportKanbanBoard = this.kanbanOps.exportKanbanBoard.bind(this.kanbanOps);
    this.importKanbanBoard = this.kanbanOps.importKanbanBoard.bind(this.kanbanOps);
    this.repairKanbanBoard = this.kanbanOps.repairKanbanBoard.bind(this.kanbanOps);
    this.gcKanbanBoard = this.kanbanOps.gcKanbanBoard.bind(this.kanbanOps);
    this.kanbanWatch = new HermesKanbanWatchBridge(this.binPath, this.runner);
    this.getKanbanStats = this.kanbanWatch.getKanbanStats.bind(this.kanbanWatch);
    this.watchKanbanBoard = this.kanbanWatch.watchKanbanBoard.bind(this.kanbanWatch);
    this.gatewayAdmin = new HermesGatewayAdminBridge(this.binPath, this.runner);
    this.installSkill = this.gatewayAdmin.installSkill.bind(this.gatewayAdmin);
    this.pauseHermes = this.gatewayAdmin.pauseHermes.bind(this.gatewayAdmin);
    this.resumeHermes = this.gatewayAdmin.resumeHermes.bind(this.gatewayAdmin);
    this.restartGateway = this.gatewayAdmin.restartGateway.bind(this.gatewayAdmin);
    this.setProfileModel = this.gatewayAdmin.setProfileModel.bind(this.gatewayAdmin);
    this.cronStatus = this.gatewayAdmin.cronStatus.bind(this.gatewayAdmin);
    this.cronRuns = this.gatewayAdmin.cronRuns.bind(this.gatewayAdmin);
    this.cronIncidents = this.gatewayAdmin.cronIncidents.bind(this.gatewayAdmin);
    this.cronDoctor = this.gatewayAdmin.cronDoctor.bind(this.gatewayAdmin);
    this.cronList = this.gatewayAdmin.cronList.bind(this.gatewayAdmin);
    this.cronCancel = this.gatewayAdmin.cronCancel.bind(this.gatewayAdmin);
    this.cronAcknowledgeIncident = this.gatewayAdmin.cronAcknowledgeIncident.bind(this.gatewayAdmin);
    this.cronNotepad = this.gatewayAdmin.cronNotepad.bind(this.gatewayAdmin);
    this.usageQuota = this.gatewayAdmin.usageQuota.bind(this.gatewayAdmin);
    this.insights = this.gatewayAdmin.insights.bind(this.gatewayAdmin);
    this.hermesLogs = this.gatewayAdmin.hermesLogs.bind(this.gatewayAdmin);
    this.doctorReport = this.gatewayAdmin.doctorReport.bind(this.gatewayAdmin);
    this.statusReport = this.gatewayAdmin.statusReport.bind(this.gatewayAdmin);
    this.monitoringStatus = this.gatewayAdmin.monitoringStatus.bind(this.gatewayAdmin);
    this.gatewayEnsure = this.gatewayAdmin.gatewayEnsure.bind(this.gatewayAdmin);
    this.gatewayStatus = this.gatewayAdmin.gatewayStatus.bind(this.gatewayAdmin);
    this.gatewayList = this.gatewayAdmin.gatewayList.bind(this.gatewayAdmin);
    this.pluginsList = this.gatewayAdmin.pluginsList.bind(this.gatewayAdmin);
    this.pluginShow = this.gatewayAdmin.pluginShow.bind(this.gatewayAdmin);
    this.pluginCapabilities = this.gatewayAdmin.pluginCapabilities.bind(this.gatewayAdmin);
    this.approvalsSuggest = this.gatewayAdmin.approvalsSuggest.bind(this.gatewayAdmin);
    this.approvalsTest = this.gatewayAdmin.approvalsTest.bind(this.gatewayAdmin);
    this.skillsSearchCatalog = this.gatewayAdmin.skillsSearchCatalog.bind(this.gatewayAdmin);
    this.skillsInspect = this.gatewayAdmin.skillsInspect.bind(this.gatewayAdmin);
    this.skillsCheck = this.gatewayAdmin.skillsCheck.bind(this.gatewayAdmin);
    this.skillsListCli = this.gatewayAdmin.skillsListCli.bind(this.gatewayAdmin);
    this.profileListCli = this.gatewayAdmin.profileListCli.bind(this.gatewayAdmin);
    this.profileShowCli = this.gatewayAdmin.profileShowCli.bind(this.gatewayAdmin);
    this.profileDescribe = this.gatewayAdmin.profileDescribe.bind(this.gatewayAdmin);
    this.profileCreateCli = this.gatewayAdmin.profileCreateCli.bind(this.gatewayAdmin);
    this.sessionsStats = this.gatewayAdmin.sessionsStats.bind(this.gatewayAdmin);
    this.sessionsExport = this.gatewayAdmin.sessionsExport.bind(this.gatewayAdmin);
    this.worktreeOps = new HermesWorktreeBridge(this.binPath, this.runner);
    this.listWorktrees = this.worktreeOps.listWorktrees.bind(this.worktreeOps);
    this.pruneWorktrees = this.worktreeOps.pruneWorktrees.bind(this.worktreeOps);
    this.restoreWorktree = this.worktreeOps.restoreWorktree.bind(this.worktreeOps);
    this.addWorktree = this.worktreeOps.addWorktree.bind(this.worktreeOps);
    this.getWorktreeDiff = this.worktreeOps.getWorktreeDiff.bind(this.worktreeOps);
  }

  async listProjects(opts?: { all?: boolean }): Promise<HermesProjectSummary[]> {
    const args = ["project", "list"];
    if (opts?.all) args.push("--all");
    const { stdout } = await this.runner(this.binPath, args);
    return parseHermesProjectList(stdout);
  }

  /** `hermes project create` — Hermes-side project creation (folders default to CWD-relative paths as given). */
  async createHermesProject(params: {
    name: string;
    slug?: string;
    folders?: string[];
    primary?: string;
    description?: string;
    icon?: string;
    color?: string;
    board?: string;
    use?: boolean;
  }): Promise<{ stdout: string }> {
    const name = params.name.trim();
    if (!name || name.startsWith("-")) throw new Error("Invalid Hermes project name");
    const args = ["project", "create", name];
    for (const folder of params.folders ?? []) {
      if (!folder || folder.startsWith("-")) throw new Error("Invalid Hermes project folder");
      args.push(folder);
    }
    if (params.slug) {
      assertSafeSlug(params.slug);
      args.push("--slug", params.slug);
    }
    if (params.primary) args.push("--primary", params.primary);
    if (params.description) args.push("--description", params.description.slice(0, 1000));
    if (params.icon) args.push("--icon", params.icon.slice(0, 64));
    if (params.color) args.push("--color", params.color.slice(0, 64));
    if (params.board) {
      assertSafeSlug(params.board);
      args.push("--board", params.board);
    }
    if (params.use) args.push("--use");
    return this.runner(this.binPath, args);
  }

  async addProjectFolder(
    slug: string,
    path: string,
    opts?: { label?: string; primary?: boolean },
  ): Promise<{ stdout: string }> {
    assertSafeSlug(slug);
    if (!path || path.startsWith("-")) throw new Error("Invalid folder path");
    const args = ["project", "add-folder", slug, path];
    if (opts?.label) args.push("--label", opts.label.slice(0, 200));
    if (opts?.primary) args.push("--primary");
    return this.runner(this.binPath, args);
  }

  async removeProjectFolder(slug: string, path: string): Promise<{ stdout: string }> {
    assertSafeSlug(slug);
    if (!path || path.startsWith("-")) throw new Error("Invalid folder path");
    return this.runner(this.binPath, ["project", "remove-folder", slug, path]);
  }

  async renameHermesProject(slug: string, name: string): Promise<{ stdout: string }> {
    assertSafeSlug(slug);
    const trimmed = name.trim();
    if (!trimmed || trimmed.startsWith("-")) throw new Error("Invalid Hermes project name");
    return this.runner(this.binPath, ["project", "rename", slug, trimmed]);
  }

  async setProjectPrimary(slug: string, path: string): Promise<{ stdout: string }> {
    assertSafeSlug(slug);
    if (!path || path.startsWith("-")) throw new Error("Invalid folder path");
    return this.runner(this.binPath, ["project", "set-primary", slug, path]);
  }

  async useHermesProject(slug?: string): Promise<{ stdout: string }> {
    const args = ["project", "use"];
    if (slug) {
      assertSafeSlug(slug);
      args.push(slug);
    }
    return this.runner(this.binPath, args);
  }

  async archiveHermesProject(slug: string): Promise<{ stdout: string }> {
    assertSafeSlug(slug);
    return this.runner(this.binPath, ["project", "archive", slug]);
  }

  async restoreHermesProject(slug: string): Promise<{ stdout: string }> {
    assertSafeSlug(slug);
    return this.runner(this.binPath, ["project", "restore", slug]);
  }

  /**
   * `hermes project bind-board <slug> [board]` — pushes Hermes 365's board
   * binding into Hermes state (also best-effort sets the board's
   * default_workdir to the project primary path upstream).
   */
  async bindProjectBoard(slug: string, board: string | null): Promise<{ stdout: string }> {
    assertSafeSlug(slug);
    const args = ["project", "bind-board", slug];
    if (board) {
      assertSafeSlug(board);
      args.push(board);
    }
    return this.runner(this.binPath, args);
  }

  async listKanbanBoards(): Promise<HermesKanbanBoardSummary[]> {
    // Prefer --json: it carries project_id, the Hermes-side project↔board
    // binding. Older CLIs without --json fall back to the text table.
    try {
      const { stdout } = await this.runner(this.binPath, ["kanban", "boards", "list", "--json"]);
      const parsed = parseHermesKanbanBoardsJson(stdout);
      if (parsed) return parsed;
    } catch {
      // Fall through to the text table below.
    }
    const { stdout } = await this.runner(this.binPath, ["kanban", "boards", "list"]);
    return parseHermesKanbanBoards(stdout);
  }

  /** Identity lookup: `hermes project show <slug>` leads with "<slug>  [p_…]". */
  async showProject(slug: string): Promise<HermesProjectShow> {
    assertSafeSlug(slug);
    const { stdout } = await this.runner(this.binPath, ["project", "show", slug]);
    return parseHermesProjectShow(stdout, slug);
  }

  async listKanbanTasks(boardSlug = "default"): Promise<HermesKanbanTask[]> {
    assertSafeSlug(boardSlug);
    // Prefer structured --json (carries body/priority/result/workspace…);
    // fall back to the text table for CLIs without it. The text parser must
    // strip the status-icon prefix real CLI lines carry (see its comment).
    try {
      const { stdout } = await this.runner(this.binPath, ["kanban", "--board", boardSlug, "list", "--json"]);
      const parsed = parseHermesKanbanTasksJson(stdout, boardSlug);
      if (parsed) return parsed;
    } catch {
      // Fall through to the text table below.
    }
    const { stdout } = await this.runner(this.binPath, ["kanban", "--board", boardSlug, "list"]);
    return parseHermesKanbanTasks(stdout, boardSlug);
  }

  async createKanbanTask(params: {
    boardSlug: string;
    title: string;
    body?: string;
    assignee?: string;
    priority?: number;
    parents?: string[];
    triage?: boolean;
    workspace?: string;
    branch?: string;
    project?: string;
    tenant?: string;
    idempotencyKey?: string;
    maxRuntime?: string;
    createdBy?: string;
    skills?: string[];
    maxRetries?: number;
    model?: string;
    provider?: string;
    completionContract?: string;
    goal?: boolean;
    goalMaxTurns?: number;
    initialStatus?: "blocked" | "running";
  }): Promise<{ stdout: string }> {
    assertSafeSlug(params.boardSlug);
    const args = ["kanban", "--board", params.boardSlug, "create", params.title];
    // `=` forms so values starting with "-" survive argparse (same
    // hardening as editKanbanTask below).
    if (params.body) args.push(`--body=${params.body}`);
    if (params.assignee) {
      assertSafeSlug(params.assignee);
      args.push(`--assignee=${params.assignee}`);
    }
    if (params.priority !== undefined) args.push(`--priority=${Math.trunc(params.priority)}`);
    for (const parent of params.parents ?? []) {
      assertSafeSlug(parent);
      args.push(`--parent=${parent}`);
    }
    if (params.triage) args.push("--triage");
    if (params.workspace) {
      // scratch | worktree | worktree:<path> | dir:<path> — = form keeps
      // path values (incl. leading-dash segments) argparse-safe.
      if (!/^(scratch|worktree(:.+)?|dir:.+)$/.test(params.workspace)) {
        throw new Error(`Unsafe workspace value rejected: ${params.workspace}`);
      }
      args.push(`--workspace=${params.workspace}`);
    }
    if (params.branch) {
      assertNoLeadingDash(params.branch, "branch name");
      args.push(`--branch=${params.branch}`);
    }
    if (params.project) {
      assertSafeSlug(params.project);
      args.push(`--project=${params.project}`);
    }
    if (params.tenant) {
      assertSafeSlug(params.tenant);
      args.push(`--tenant=${params.tenant}`);
    }
    if (params.idempotencyKey) {
      assertNoLeadingDash(params.idempotencyKey, "idempotency key");
      args.push(`--idempotency-key=${params.idempotencyKey}`);
    }
    if (params.maxRuntime) {
      assertNoLeadingDash(params.maxRuntime, "max runtime");
      args.push(`--max-runtime=${params.maxRuntime}`);
    }
    if (params.createdBy) {
      assertNoLeadingDash(params.createdBy, "created-by");
      args.push(`--created-by=${params.createdBy}`);
    }
    for (const skill of params.skills ?? []) {
      assertSafeSlug(skill);
      args.push(`--skill=${skill}`);
    }
    if (params.maxRetries !== undefined) args.push(`--max-retries=${Math.trunc(params.maxRetries)}`);
    if (params.model) {
      assertNoLeadingDash(params.model, "model");
      args.push(`--model=${params.model}`);
    }
    if (params.provider) {
      assertNoLeadingDash(params.provider, "provider");
      args.push(`--provider=${params.provider}`);
    }
    if (params.completionContract) {
      assertNoLeadingDash(params.completionContract, "completion contract");
      args.push(`--completion-contract=${params.completionContract}`);
    }
    if (params.goal) args.push("--goal");
    if (params.goalMaxTurns !== undefined) args.push(`--goal-max-turns=${Math.trunc(params.goalMaxTurns)}`);
    if (params.initialStatus) args.push(`--initial-status=${params.initialStatus}`);
    const { stdout } = await this.runner(this.binPath, args);
    return { stdout };
  }

  async transitionKanbanTask(
    boardSlug: string,
    taskId: string,
    action: "complete" | "block" | "unblock" | "request-review",
  ): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    const { stdout } = await this.runner(this.binPath, ["kanban", "--board", boardSlug, action, taskId]);
    return { stdout };
  }

  /**
   * `hermes kanban swarm` — --verifier/--synthesizer are argparse-required
   * in v0.23.1 (omitting them fails before any card is created); workers
   * are repeatable PROFILE:TITLE[:SKILL,SKILL] cards.
   */
  async launchKanbanSwarm(params: {
    boardSlug: string;
    goal: string;
    verifier: string;
    synthesizer: string;
    workers?: Array<{ profile: string; title: string; skills?: string[] }>;
    tenant?: string;
    priority?: number;
    createdBy?: string;
    idempotencyKey?: string;
  }): Promise<{ stdout: string }> {
    assertSafeSlug(params.boardSlug);
    assertSafeSlug(params.verifier);
    assertSafeSlug(params.synthesizer);
    assertNoLeadingDash(params.goal, "swarm goal");
    if (!params.workers || params.workers.length === 0) {
      throw new Error("Swarm requires at least one --worker card (Hermes handler rejects empty swarms)");
    }
    const args = ["kanban", "--board", params.boardSlug, "swarm", params.goal];
    for (const worker of params.workers ?? []) {
      assertSafeSlug(worker.profile);
      if (/[:,\n]/.test(worker.title)) throw new Error("Invalid swarm worker title");
      const skillPart = worker.skills?.length ? `:${worker.skills.join(",")}` : "";
      args.push("--worker", `${worker.profile}:${worker.title}${skillPart}`);
    }
    args.push("--verifier", params.verifier, "--synthesizer", params.synthesizer);
    if (params.tenant) {
      assertSafeSlug(params.tenant);
      args.push("--tenant", params.tenant);
    }
    if (params.priority !== undefined) args.push("--priority", String(Math.trunc(params.priority)));
    if (params.createdBy) {
      assertSafeSlug(params.createdBy);
      args.push("--created-by", params.createdBy);
    }
    if (params.idempotencyKey) {
      assertNoLeadingDash(params.idempotencyKey, "idempotency key");
      args.push("--idempotency-key", params.idempotencyKey);
    }
    args.push("--json");
    const { stdout } = await this.runner(this.binPath, args);
    return { stdout };
  }

  async showKanbanTask(boardSlug: string, taskId: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    return this.runner(this.binPath, ["kanban", "--board", boardSlug, "show", taskId]);
  }

  async assignKanbanTask(boardSlug: string, taskId: string, assignee: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    assertSafeSlug(assignee);
    return this.runner(this.binPath, ["kanban", "--board", boardSlug, "assign", taskId, assignee]);
  }

  async commentKanbanTask(boardSlug: string, taskId: string, comment: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    return this.runner(this.binPath, ["kanban", "--board", boardSlug, "comment", taskId, comment]);
  }

  async decomposeKanbanTask(boardSlug: string, taskId: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    return this.runner(this.binPath, ["kanban", "--board", boardSlug, "decompose", taskId]);
  }

  async linkKanbanTasks(boardSlug: string, parentId: string, childId: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(parentId);
    assertSafeSlug(childId);
    return this.runner(this.binPath, ["kanban", "--board", boardSlug, "link", parentId, childId]);
  }

  async unlinkKanbanTasks(boardSlug: string, parentId: string, childId: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(parentId);
    assertSafeSlug(childId);
    return this.runner(this.binPath, ["kanban", "--board", boardSlug, "unlink", parentId, childId]);
  }

  async scheduleKanbanTask(boardSlug: string, taskId: string, reason?: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    if (reason) assertNoLeadingDash(reason, "schedule reason");
    const args = ["kanban", "--board", boardSlug, "schedule", taskId];
    if (reason) args.push(reason);
    return this.runner(this.binPath, args);
  }

  async requestChanges(boardSlug: string, taskId: string, reason: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    assertNoLeadingDash(reason, "request-changes reason");
    return this.runner(this.binPath, ["kanban", "--board", boardSlug, "request-changes", taskId, reason]);
  }

  async reopenReview(boardSlug: string, taskId: string, reason?: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    const args = ["kanban", "--board", boardSlug, "reopen-review"];
    if (reason) args.push(`--reason=${reason}`);
    args.push(taskId);
    return this.runner(this.binPath, args);
  }

  async promoteKanbanTask(boardSlug: string, taskId: string, reason?: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    if (reason) assertNoLeadingDash(reason, "promote reason");
    const args = ["kanban", "--board", boardSlug, "promote", taskId];
    if (reason) args.push(reason);
    return this.runner(this.binPath, args);
  }

  async archiveKanbanTask(boardSlug: string, taskId: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    return this.runner(this.binPath, ["kanban", "--board", boardSlug, "archive", taskId]);
  }

  async specifyKanbanTask(boardSlug: string, taskId: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    return this.runner(this.binPath, ["kanban", "--board", boardSlug, "specify", taskId]);
  }

  async setKanbanTaskModel(
    boardSlug: string,
    taskId: string,
    model: string | null,
    provider?: string,
  ): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    if (model) assertNoLeadingDash(model, "model");
    const args = ["kanban", "--board", boardSlug, "set-model"];
    if (provider) {
      assertSafeSlug(provider);
      args.push(`--provider=${provider}`);
    }
    args.push(taskId, model ?? "none");
    return this.runner(this.binPath, args);
  }

  async editKanbanTask(
    boardSlug: string,
    taskId: string,
    fields: { title?: string; body?: string; priority?: number; result?: string; summary?: string; metadata?: string },
  ): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    const args = ["kanban", "--board", boardSlug, "edit"];
    // `=` forms: argparse treats a following "-…" token as a new option
    // instead of this flag's value.
    if (fields.title) args.push(`--title=${fields.title}`);
    if (fields.body) args.push(`--body=${fields.body}`);
    if (fields.priority !== undefined) args.push(`--priority=${Math.trunc(fields.priority)}`);
    if (fields.result !== undefined) args.push(`--result=${fields.result}`);
    if (fields.summary !== undefined) args.push(`--summary=${fields.summary}`);
    if (fields.metadata !== undefined) args.push(`--metadata=${fields.metadata}`);
    args.push(taskId);
    return this.runner(this.binPath, args);
  }

  async claimKanbanTask(boardSlug: string, taskId: string, ttlSeconds?: number): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    const args = ["kanban", "--board", boardSlug, "claim"];
    if (ttlSeconds) args.push("--ttl", String(Math.trunc(ttlSeconds)));
    args.push(taskId);
    return this.runner(this.binPath, args);
  }

  // Kanban ops cluster lives in KanbanOpsBridge (kanban-ops.ts); these
  // bound delegations preserve the public HermesCliBridge surface.
  completeKanbanTasks!: KanbanOpsBridge["completeKanbanTasks"];
  archiveKanbanTasks!: KanbanOpsBridge["archiveKanbanTasks"];
  reclaimKanbanTask!: KanbanOpsBridge["reclaimKanbanTask"];
  reassignKanbanTask!: KanbanOpsBridge["reassignKanbanTask"];
  listKanbanAssignees!: KanbanOpsBridge["listKanbanAssignees"];
  getKanbanDiagnostics!: KanbanOpsBridge["getKanbanDiagnostics"];
  attachKanbanTask!: KanbanOpsBridge["attachKanbanTask"];
  listKanbanAttachments!: KanbanOpsBridge["listKanbanAttachments"];
  removeKanbanAttachment!: KanbanOpsBridge["removeKanbanAttachment"];
  getKanbanTaskLog!: KanbanOpsBridge["getKanbanTaskLog"];
  getKanbanTaskRuns!: KanbanOpsBridge["getKanbanTaskRuns"];
  getKanbanTaskContext!: KanbanOpsBridge["getKanbanTaskContext"];
  showKanbanTaskJson!: KanbanOpsBridge["showKanbanTaskJson"];
  dispatchKanbanBoard!: KanbanOpsBridge["dispatchKanbanBoard"];
  subscribeKanbanNotify!: KanbanOpsBridge["subscribeKanbanNotify"];
  listKanbanNotify!: KanbanOpsBridge["listKanbanNotify"];
  unsubscribeKanbanNotify!: KanbanOpsBridge["unsubscribeKanbanNotify"];
  createKanbanBoard!: KanbanOpsBridge["createKanbanBoard"];
  renameKanbanBoard!: KanbanOpsBridge["renameKanbanBoard"];
  setKanbanBoardWorkdir!: KanbanOpsBridge["setKanbanBoardWorkdir"];
  archiveKanbanBoard!: KanbanOpsBridge["archiveKanbanBoard"];
  exportKanbanBoard!: KanbanOpsBridge["exportKanbanBoard"];
  importKanbanBoard!: KanbanOpsBridge["importKanbanBoard"];
  repairKanbanBoard!: KanbanOpsBridge["repairKanbanBoard"];
  gcKanbanBoard!: KanbanOpsBridge["gcKanbanBoard"];

  // Watch lifecycle lives in HermesKanbanWatchBridge (kanban-watch.ts).
  getKanbanStats!: HermesKanbanWatchBridge["getKanbanStats"];
  watchKanbanBoard!: HermesKanbanWatchBridge["watchKanbanBoard"];

  // Gateway administration lives in HermesGatewayAdminBridge (gateway-admin.ts).
  installSkill!: HermesGatewayAdminBridge["installSkill"];
  pauseHermes!: HermesGatewayAdminBridge["pauseHermes"];
  resumeHermes!: HermesGatewayAdminBridge["resumeHermes"];
  restartGateway!: HermesGatewayAdminBridge["restartGateway"];
  setProfileModel!: HermesGatewayAdminBridge["setProfileModel"];
  cronStatus!: HermesGatewayAdminBridge["cronStatus"];
  cronRuns!: HermesGatewayAdminBridge["cronRuns"];
  cronIncidents!: HermesGatewayAdminBridge["cronIncidents"];
  cronDoctor!: HermesGatewayAdminBridge["cronDoctor"];
  cronList!: HermesGatewayAdminBridge["cronList"];
  cronCancel!: HermesGatewayAdminBridge["cronCancel"];
  cronAcknowledgeIncident!: HermesGatewayAdminBridge["cronAcknowledgeIncident"];
  cronNotepad!: HermesGatewayAdminBridge["cronNotepad"];
  usageQuota!: HermesGatewayAdminBridge["usageQuota"];
  insights!: HermesGatewayAdminBridge["insights"];
  hermesLogs!: HermesGatewayAdminBridge["hermesLogs"];
  doctorReport!: HermesGatewayAdminBridge["doctorReport"];
  statusReport!: HermesGatewayAdminBridge["statusReport"];
  monitoringStatus!: HermesGatewayAdminBridge["monitoringStatus"];
  gatewayEnsure!: HermesGatewayAdminBridge["gatewayEnsure"];
  gatewayStatus!: HermesGatewayAdminBridge["gatewayStatus"];
  gatewayList!: HermesGatewayAdminBridge["gatewayList"];
  pluginsList!: HermesGatewayAdminBridge["pluginsList"];
  pluginShow!: HermesGatewayAdminBridge["pluginShow"];
  pluginCapabilities!: HermesGatewayAdminBridge["pluginCapabilities"];
  approvalsSuggest!: HermesGatewayAdminBridge["approvalsSuggest"];
  approvalsTest!: HermesGatewayAdminBridge["approvalsTest"];
  skillsSearchCatalog!: HermesGatewayAdminBridge["skillsSearchCatalog"];
  skillsInspect!: HermesGatewayAdminBridge["skillsInspect"];
  skillsCheck!: HermesGatewayAdminBridge["skillsCheck"];
  skillsListCli!: HermesGatewayAdminBridge["skillsListCli"];
  profileListCli!: HermesGatewayAdminBridge["profileListCli"];
  profileShowCli!: HermesGatewayAdminBridge["profileShowCli"];
  profileDescribe!: HermesGatewayAdminBridge["profileDescribe"];
  profileCreateCli!: HermesGatewayAdminBridge["profileCreateCli"];
  sessionsStats!: HermesGatewayAdminBridge["sessionsStats"];
  sessionsExport!: HermesGatewayAdminBridge["sessionsExport"];

  // Git worktree operations live in HermesWorktreeBridge (worktree-ops.ts).
  listWorktrees!: HermesWorktreeBridge["listWorktrees"];
  pruneWorktrees!: HermesWorktreeBridge["pruneWorktrees"];
  restoreWorktree!: HermesWorktreeBridge["restoreWorktree"];
  addWorktree!: HermesWorktreeBridge["addWorktree"];
  getWorktreeDiff!: HermesWorktreeBridge["getWorktreeDiff"];
}

// Guards live in guards.ts (leaf module); re-exported for public-API compat.
export { assertNoLeadingDash, assertSafeSlug } from "./guards.js";

export function parseHermesProjectList(stdout: string): HermesProjectSummary[] {
  const results: HermesProjectSummary[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    const match = /^(\*)?\s*([a-zA-Z0-9._-]+)\s+(.+?)\s+\[(\d+)\s+folder\(s\)\]\s*$/.exec(line);
    if (!match) continue;
    const [, activeMark, slug, name, folders] = match;
    if (!slug || !name || !folders) continue;
    results.push({
      active: activeMark === "*",
      slug,
      name: name.trim(),
      folderCount: Number(folders),
    });
  }
  return results;
}

/** Parses `hermes project show <slug>` header line for the [p_…] project id. */
export function parseHermesProjectShow(stdout: string, slug: string): HermesProjectShow {
  const firstLine = stdout.split(/\r?\n/, 1)[0] ?? "";
  const match = firstLine.match(/\[([A-Za-z0-9_-]+)\]/);
  return { slug, projectId: match?.[1] ?? null };
}
