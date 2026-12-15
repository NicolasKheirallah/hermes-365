import { execFile, spawn } from "node:child_process";
import { KanbanOpsBridge, parseHermesKanbanTasksJson } from "./kanban-ops.js";

export { parseHermesKanbanAssigneesJson, parseHermesKanbanTasksJson } from "./kanban-ops.js";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Node >= 20 refuses to spawn .bat/.cmd shims without a shell (CVE-2024-27980
 * hardening). Hermes installed via a shim (e.g. npm-style wrappers) on Windows
 * needs `shell: true`; a real .exe spawns directly either way, so only shim
 * paths pay the shell. Args reaching spawn here are internal literals plus
 * slug/id values validated upstream (assertSafeSlug and friends).
 */
function needsWindowsShell(bin: string): boolean {
  return process.platform === "win32" && /\.(bat|cmd)$/i.test(bin);
}

/**
 * Quoting for the win32 shell path: `shell: true` joins argv with spaces and
 * no escaping, so any argument containing a space would split, and cmd
 * metacharacters (& | < > ( ) ^ %), quotes, or newlines would be parsed by
 * cmd.exe instead of reaching the CLI as data. Fail closed on those (an
 * authenticated collaborator's free-text title/body must never become shell
 * syntax); wrap everything else in double quotes. Internal literals and
 * slug/id args never trip the rejection.
 */
export function quoteWindowsShellArgs(args: string[]): string[] {
  return args.map((arg) => {
    if (/[&|<>()^%"\r\n]/.test(arg)) {
      throw new Error(
        "Refusing to spawn the Hermes CLI through a Windows shell shim: an argument contains characters that cannot be quoted safely (& | < > ( ) ^ % \" or newline). Use a native hermes.exe install or remove those characters.",
      );
    }
    return `"${arg}"`;
  });
}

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
  }

  async listProjects(): Promise<HermesProjectSummary[]> {
    const { stdout } = await this.runner(this.binPath, ["project", "list"]);
    return parseHermesProjectList(stdout);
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

  async launchKanbanSwarm(params: { boardSlug: string; goal: string }): Promise<{ stdout: string }> {
    assertSafeSlug(params.boardSlug);
    const { stdout } = await this.runner(this.binPath, ["kanban", "--board", params.boardSlug, "swarm", params.goal]);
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

  /** Per-status/per-assignee counts (JSON when available, raw text otherwise). */
  async getKanbanStats(boardSlug: string): Promise<unknown> {
    assertSafeSlug(boardSlug);
    const { stdout } = await this.runner(this.binPath, ["kanban", "--board", boardSlug, "stats", "--json"]);
    try {
      return JSON.parse(stdout) as unknown;
    } catch {
      return { raw: stdout };
    }
  }

  /**
   * Streams `hermes kanban watch` for one board as activity hints: the
   * banner line is skipped, every subsequent stdout line invokes onActivity
   * (line formats are upstream human text, since callers treat them purely as
   * "something changed, re-check stats"). onExit fires exactly once when the
   * process ends or fails to spawn. Returns an idempotent stop function.
   * Does not route through CommandRunner (which is request/response only).
   */
  watchKanbanBoard(
    boardSlug: string,
    handlers: { onActivity: () => void; onExit: (error?: Error) => void },
  ): () => void {
    assertSafeSlug(boardSlug);
    const watchArgs = ["kanban", "--board", boardSlug, "watch", "--interval", "1"];
    const useShell = needsWindowsShell(this.binPath);
    const child = spawn(this.binPath, useShell ? quoteWindowsShellArgs(watchArgs) : watchArgs, {
      stdio: ["ignore", "pipe", "pipe"],
      shell: useShell,
    });
    let buffer = "";
    let sawBanner = false;
    let exited = false;
    const finish = (error?: Error) => {
      if (exited) return;
      exited = true;
      handlers.onExit(error);
    };
    child.stdout?.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!sawBanner) {
          sawBanner = true; // "Watching kanban events (initial board '…')."
          continue;
        }
        if (!line.trim()) continue;
        // Worker heartbeats are timer noise, not board mutations: skip them
        // so hint polls only fire on real task events. Unparseable lines
        // still hint (fail-open; the stats fingerprint confirms changes).
        const kind = line.match(/^\[[^\]]+\]\s+\S+\s+(\S+)\s+\(/)?.[1];
        if (kind === "heartbeat") continue;
        handlers.onActivity();
      }
    });
    child.stderr?.on("data", () => undefined); // drained; hints come from stdout
    child.on("error", (err) => finish(err instanceof Error ? err : new Error(String(err))));
    child.on("close", () => finish());
    let stopped = false;
    let killTimer: ReturnType<typeof setTimeout> | null = null;
    child.on("close", () => {
      if (killTimer) clearTimeout(killTimer);
    });
    return () => {
      if (stopped) return;
      stopped = true;
      const killTree = () => {
        if (child.pid) execFile("taskkill", ["/pid", String(child.pid), "/t", "/f"], () => undefined);
      };
      if (process.platform === "win32" && child.pid) {
        // Shell-spawned .bat/.cmd shims run the real CLI as a grandchild;
        // child.kill() would orphan it, and the orphan holds our stdout pipe
        // open so 'close' never fires. Kill the whole tree instead — and do
        // NOT SIGTERM first: child.kill() terminates the shell instantly,
        // after which taskkill can no longer enumerate the tree.
        killTree();
      } else {
        child.kill("SIGTERM");
      }
      // Escalate: a SIGTERM-ignoring hung watch must not orphan per restart.
      killTimer = setTimeout(() => {
        if (process.platform === "win32") killTree();
        else child.kill("SIGKILL");
      }, 2_000);
      killTimer.unref?.();
    };
  }

  /**
   * Installs a Hermes skill by registry identifier or SKILL.md URL.
   * Never passes --force: skills blocked by Hermes' scan verdict stay blocked.
   */
  async installSkill(params: { identifier: string; category?: string; name?: string }): Promise<{ stdout: string }> {
    const id = params.identifier.trim();
    const isUrl = /^https:\/\/\S+$/.test(id);
    const isSlug = /^[A-Za-z0-9][A-Za-z0-9._\-/]*$/.test(id);
    if ((!isUrl && !isSlug) || id.startsWith("-") || /[\s\\'"]/.test(id)) {
      throw new Error("Invalid skill identifier");
    }
    const args = ["skills", "install", "--yes"];
    if (params.category) {
      assertSafeSlug(params.category);
      args.push("--category", params.category);
    }
    if (params.name) args.push(`--name=${params.name.slice(0, 200)}`);
    args.push(id);
    return this.runner(this.binPath, args, { timeoutMs: 120_000 });
  }

  async pauseHermes(): Promise<{ stdout: string }> {
    const { stdout } = await this.runner(this.binPath, ["pause"]);
    return { stdout };
  }

  async resumeHermes(): Promise<{ stdout: string }> {
    const { stdout } = await this.runner(this.binPath, ["resume"]);
    return { stdout };
  }

  async listWorktrees(): Promise<{ stdout: string }> {
    const { stdout } = await this.runner(this.binPath, ["worktree", "list"]);
    return { stdout };
  }

  /** Creates a Git worktree for a project repo (Hermes has no `worktree add`). */
  async addWorktree(params: {
    repoPath: string;
    destPath: string;
    branch: string;
    createBranch: boolean;
  }): Promise<{ stdout: string }> {
    assertNoLeadingDash(params.branch, "branch name");
    const args = ["-C", params.repoPath, "worktree", "add"];
    if (params.createBranch) args.push("-b", params.branch);
    args.push(params.destPath, params.branch);
    return this.runner("git", args);
  }

  /** Diff inspector data for one worktree (status vs HEAD + stat + capped diff). */
  async getWorktreeDiff(destPath: string): Promise<{ status: string; stat: string; diff: string }> {
    const [status, stat, diff] = await Promise.all([
      this.runner("git", ["-C", destPath, "status", "--porcelain"]),
      this.runner("git", ["-C", destPath, "diff", "HEAD", "--stat"]),
      this.runner("git", ["-C", destPath, "diff", "HEAD"]),
    ]);
    return { status: status.stdout, stat: stat.stdout, diff: diff.stdout };
  }

  async setProfileModel(params: { profileSlug: string; model: string; provider?: string }): Promise<void> {
    assertSafeSlug(params.profileSlug);
    if (!/^[a-zA-Z0-9._:/-]+$/.test(params.model) || params.model.startsWith("-")) {
      throw new Error(`Unsafe model identifier rejected: ${params.model}`);
    }
    await this.runner(this.binPath, ["-p", params.profileSlug, "config", "set", "model.default", params.model]);
    if (params.provider) {
      if (!/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(params.provider)) {
        throw new Error(`Unsafe provider identifier rejected: ${params.provider}`);
      }
      await this.runner(this.binPath, ["-p", params.profileSlug, "config", "set", "model.provider", params.provider]);
    }
  }
}

export function assertSafeSlug(slug: string): void {
  // First char may not be "-": a leading dash turns the value into an option
  // for argparse/git instead of the intended positional.
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(slug)) {
    throw new Error(`Unsafe Hermes identifier rejected: ${slug}`);
  }
}

/** Rejects values a CLI would parse as flags instead of positional text. */
export function assertNoLeadingDash(value: string, label: string): void {
  if (value.startsWith("-")) {
    throw new Error(`Unsafe ${label} rejected: values must not start with "-"`);
  }
}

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

export function parseHermesKanbanBoards(stdout: string): HermesKanbanBoardSummary[] {
  const boards: HermesKanbanBoardSummary[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("SLUG") || trimmed.startsWith("Current board:")) continue;
    const current = trimmed.startsWith("●") || trimmed.startsWith("*");
    const cleaned = trimmed.replace(/^[●*]\s*/, "");
    const parts = cleaned.split(/\s{2,}/);
    if (parts.length < 2) continue;
    const slug = (parts[0] ?? "").trim();
    const name = (parts[1] ?? "").trim();
    const countsRaw = parts[2] ?? "";
    const counts: Record<string, number> = {};
    for (const pair of countsRaw.split(",")) {
      const [k, v] = pair.split("=").map((s) => s.trim());
      if (k && v && !Number.isNaN(Number(v))) {
        counts[k] = Number(v);
      }
    }
    boards.push({ slug, name, counts, current, projectId: null });
  }
  return boards;
}

/** Parses `hermes kanban boards list --json`; null when output isn't that shape. */
export function parseHermesKanbanBoardsJson(stdout: string): HermesKanbanBoardSummary[] | null {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const boards: HermesKanbanBoardSummary[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    if (typeof e.slug !== "string" || !e.slug) continue;
    const counts: Record<string, number> = {};
    if (e.counts && typeof e.counts === "object") {
      for (const [k, v] of Object.entries(e.counts as Record<string, unknown>)) {
        if (typeof v === "number" && Number.isFinite(v)) counts[k] = v;
      }
    }
    boards.push({
      slug: e.slug,
      name: typeof e.name === "string" ? e.name : e.slug,
      counts,
      current: e.is_current === true,
      projectId: typeof e.project_id === "string" && e.project_id ? e.project_id : null,
    });
  }
  return boards;
}

/** Parses `hermes project show <slug>` header line for the [p_…] project id. */
export function parseHermesProjectShow(stdout: string, slug: string): HermesProjectShow {
  const firstLine = stdout.split(/\r?\n/, 1)[0] ?? "";
  const match = firstLine.match(/\[([A-Za-z0-9_-]+)\]/);
  return { slug, projectId: match?.[1] ?? null };
}

export function parseHermesKanbanTasks(stdout: string, boardSlug: string): HermesKanbanTask[] {
  const tasks: HermesKanbanTask[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("ID") || trimmed.startsWith("─") || trimmed.startsWith("-")) {
      continue;
    }
    // Real CLI list lines are prefixed with the status column icon
    // ("✓ t_…  done  …", "◻ t_…  todo  …", "● t_…  running  …"). Without
    // stripping it, the parsed id is "✓ t_…" and every follow-up action
    // (edit/assign/comment/transition) is rejected as an unsafe identifier.
    const line = trimmed.replace(/^[^\p{L}\p{N}_]+\s+/u, "");
    // Supports tabular lines: "<id>  <status>  <assignee>  <title>"
    const parts = line.split(/\s{2,}/);
    const [id, status, assigneeRaw] = parts;
    if (parts.length >= 3 && id && status) {
      tasks.push({
        id,
        // Hermes' working status is "running"; normalize the legacy
        // "in_progress" spelling some boards/tooling may emit.
        status: status.toLowerCase() === "in_progress" ? "running" : status.toLowerCase(),
        assignee:
          parts.length >= 4 && assigneeRaw !== undefined && assigneeRaw !== "-" && assigneeRaw !== "(unassigned)"
            ? assigneeRaw
            : null,
        title: parts.slice(parts.length >= 4 ? 3 : 2).join(" "),
        boardSlug,
      });
    }
  }
  return tasks;
}
