import type { CommandRunner, HermesKanbanAssignee } from "./hermes-cli-bridge.js";
import { assertNoLeadingDash, assertSafeSlug } from "./guards.js";
import { parseHermesKanbanAssigneesJson } from "./parsers.js";

/** True when a CLI failure is an argparse-style usage rejection (pre-execution). */
function isCliUsageError(err: unknown): boolean {
  const e = err as { code?: unknown; stdout?: unknown; stderr?: unknown; message?: unknown };
  if (e.code === 2) return true;
  const text = [e.stderr, e.stdout, e.message].filter((v): v is string => typeof v === "string").join("\n");
  return /unrecognized arguments|invalid choice|unknown (flag|option|argument)|^usage:/im.test(text);
}

/**
 * Kanban operations cluster extracted from HermesCliBridge: multi-task
 * complete/archive, reclaim/reassign, diagnostics, assignees, attachments,
 * log/runs/context, dispatch, notify subscriptions, board administration,
 * repair, and gc. Constructed with the shared runner + binPath; the public
 * HermesCliBridge API delegates here so callers and fake-runner test
 * injection stay unchanged.
 */
export class KanbanOpsBridge {
  constructor(
    private readonly binPath: string,
    private readonly runner: CommandRunner,
  ) {}

  /**
   * Runs a `--json` command; on runner failure (older CLI without `--json`
   * support) falls back to the text variant. A successful run whose stdout
   * fails to parse returns `{ raw }` WITHOUT re-running — re-running would
   * execute mutating commands (dispatch, repair) twice on benign output
   * drift (audit ARCH-3).
   */
  private async runJsonWithFallback(
    jsonArgs: string[],
    fallbackArgs: string[],
    opts?: { mutating?: boolean },
  ): Promise<unknown> {
    let stdout: string;
    try {
      ({ stdout } = await this.runner(this.binPath, jsonArgs));
    } catch (err) {
      // Mutating commands (dispatch/repair): a runner failure AFTER side
      // effects (workers spawned, then non-zero exit) must not re-run the
      // command in text mode. Only fall back on usage errors (the CLI
      // rejecting --json itself: exit 2 / argparse diagnostics), which
      // provably happen before any work is done (reviewer ARCH-3 residual).
      if (opts?.mutating && !isCliUsageError(err)) throw err;
      const fallback = await this.runner(this.binPath, fallbackArgs);
      return { raw: fallback.stdout };
    }
    try {
      return JSON.parse(stdout) as unknown;
    } catch {
      return { raw: stdout };
    }
  }

  /** Completes one or more tasks (CLI `complete` accepts many ids at once). */
  async completeKanbanTasks(
    boardSlug: string,
    taskIds: string[],
    opts?: { result?: string; summary?: string; metadata?: string; force?: boolean },
  ): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    for (const id of taskIds) assertSafeSlug(id);
    const args = ["kanban", "--board", boardSlug, "complete"];
    if (opts?.result !== undefined) args.push(`--result=${opts.result}`);
    if (opts?.summary !== undefined) args.push(`--summary=${opts.summary}`);
    if (opts?.metadata !== undefined) args.push(`--metadata=${opts.metadata}`);
    if (opts?.force) args.push("--force");
    args.push(...taskIds);
    return this.runner(this.binPath, args);
  }

  /** Archives one or more tasks (CLI `archive` accepts many ids). */
  async archiveKanbanTasks(boardSlug: string, taskIds: string[]): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    for (const id of taskIds) assertSafeSlug(id);
    return this.runner(this.binPath, ["kanban", "--board", boardSlug, "archive", ...taskIds]);
  }

  /** Releases an active worker claim (running task returns to the queue). */
  async reclaimKanbanTask(boardSlug: string, taskId: string, reason?: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    const args = ["kanban", "--board", boardSlug, "reclaim"];
    if (reason) {
      assertNoLeadingDash(reason, "reclaim reason");
      args.push(`--reason=${reason}`);
    }
    args.push(taskId);
    return this.runner(this.binPath, args);
  }

  /** Reassigns a task, optionally reclaiming its claim first. Profile may be "none". */
  async reassignKanbanTask(
    boardSlug: string,
    taskId: string,
    profile: string,
    opts?: { reclaim?: boolean; reason?: string },
  ): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    assertSafeSlug(profile);
    const args = ["kanban", "--board", boardSlug, "reassign"];
    if (opts?.reclaim) args.push("--reclaim");
    if (opts?.reason) {
      assertNoLeadingDash(opts.reason, "reassign reason");
      args.push(`--reason=${opts.reason}`);
    }
    args.push(taskId, profile);
    return this.runner(this.binPath, args);
  }

  /** Known profiles + per-status counts on this board (JSON preferred). */
  async listKanbanAssignees(boardSlug: string): Promise<HermesKanbanAssignee[]> {
    assertSafeSlug(boardSlug);
    try {
      const { stdout } = await this.runner(this.binPath, ["kanban", "--board", boardSlug, "assignees", "--json"]);
      const parsed = parseHermesKanbanAssigneesJson(stdout);
      if (parsed) return parsed;
    } catch {
      // Text fallback below returns names only (counts unknown).
    }
    const { stdout } = await this.runner(this.binPath, ["kanban", "--board", boardSlug, "assignees"]);
    return stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((name) => ({ name, onDisk: false, counts: {} }));
  }

  /** Active board diagnostics (JSON preferred; text rides along as raw). */
  async getKanbanDiagnostics(
    boardSlug: string,
    opts?: { severity?: "warning" | "error" | "critical"; taskId?: string },
  ): Promise<unknown> {
    assertSafeSlug(boardSlug);
    const args = ["kanban", "--board", boardSlug, "diagnostics", "--json"];
    if (opts?.severity) args.push(`--severity=${opts.severity}`);
    if (opts?.taskId) {
      assertSafeSlug(opts.taskId);
      args.push(`--task=${opts.taskId}`);
    }
    return this.runJsonWithFallback(args, ["kanban", "--board", boardSlug, "diagnostics"]);
  }

  /** Attaches a server-local file to a task (path validated by the caller route). */
  async attachKanbanTask(
    boardSlug: string,
    taskId: string,
    path: string,
    opts?: { name?: string; contentType?: string; author?: string },
  ): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    const args = ["kanban", "--board", boardSlug, "attach"];
    if (opts?.contentType) args.push(`--content-type=${opts.contentType}`);
    if (opts?.name) args.push(`--name=${opts.name}`);
    if (opts?.author) args.push(`--author=${opts.author}`);
    args.push(taskId, path);
    return this.runner(this.binPath, args);
  }

  async listKanbanAttachments(boardSlug: string, taskId: string): Promise<unknown> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    return this.runJsonWithFallback(
      ["kanban", "--board", boardSlug, "attachments", "--json", taskId],
      ["kanban", "--board", boardSlug, "attachments", taskId],
    );
  }

  async removeKanbanAttachment(boardSlug: string, attachmentId: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(attachmentId);
    return this.runner(this.binPath, ["kanban", "--board", boardSlug, "attach-rm", attachmentId]);
  }

  /** Worker log tail for a task (bounded by --tail bytes when supplied). */
  async getKanbanTaskLog(boardSlug: string, taskId: string, tailBytes?: number): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    const args = ["kanban", "--board", boardSlug, "log"];
    if (tailBytes !== undefined) args.push(`--tail=${Math.max(0, Math.trunc(tailBytes))}`);
    args.push(taskId);
    try {
      return await this.runner(this.binPath, args);
    } catch (err) {
      // Hermes reports "no log yet" on stderr with a non-zero exit; that is
      // a legitimate empty-log answer, not a failure — surface it as output
      // so the UI can show it instead of an error.
      const e = err as { stdout?: unknown; stderr?: unknown };
      const text = [e.stdout, e.stderr].filter((v): v is string => typeof v === "string").join("");
      if (text.includes("(no log for")) return { stdout: text.trim() };
      throw err;
    }
  }

  /** Attempt history for a task (JSON preferred). */
  async getKanbanTaskRuns(boardSlug: string, taskId: string): Promise<unknown> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    return this.runJsonWithFallback(
      ["kanban", "--board", boardSlug, "runs", "--json", taskId],
      ["kanban", "--board", boardSlug, "runs", taskId],
    );
  }

  /** The exact context a worker sees for a task (title + body + parents + comments). */
  async getKanbanTaskContext(boardSlug: string, taskId: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    return this.runner(this.binPath, ["kanban", "--board", boardSlug, "context", taskId]);
  }

  /** Structured task detail ({task, comments, events, runs, parents, children}) or null. */
  async showKanbanTaskJson(boardSlug: string, taskId: string): Promise<unknown | null> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    try {
      const { stdout } = await this.runner(this.binPath, ["kanban", "--board", boardSlug, "show", "--json", taskId]);
      return JSON.parse(stdout) as unknown;
    } catch {
      return null;
    }
  }

  /** One dispatcher pass over the board. Dry-run spawns nothing. */
  async dispatchKanbanBoard(
    boardSlug: string,
    opts?: { dryRun?: boolean; max?: number; failureLimit?: number },
  ): Promise<unknown> {
    assertSafeSlug(boardSlug);
    const args = ["kanban", "--board", boardSlug, "dispatch", "--json"];
    if (opts?.dryRun) args.push("--dry-run");
    if (opts?.max !== undefined) args.push(`--max=${Math.max(0, Math.trunc(opts.max))}`);
    if (opts?.failureLimit !== undefined) args.push(`--failure-limit=${Math.max(0, Math.trunc(opts.failureLimit))}`);
    return this.runJsonWithFallback(
      args,
      args.filter((a) => a !== "--json"),
      { mutating: true },
    );
  }

  /** Subscribes a chat source to a task's terminal events (notify modes). */
  async subscribeKanbanNotify(
    boardSlug: string,
    taskId: string,
    opts: {
      platform: string;
      chatId: string;
      threadId?: string;
      userId?: string;
      userIdAlt?: string;
      chatType?: string;
      parentChatId?: string;
      guildId?: string;
      notifierProfile?: string;
      deliveryMode?: string;
    },
  ): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    assertNoLeadingDash(opts.platform, "notify platform");
    assertNoLeadingDash(opts.chatId, "notify chat id");
    const args = [
      "kanban",
      "--board",
      boardSlug,
      "notify-subscribe",
      `--platform=${opts.platform}`,
      `--chat-id=${opts.chatId}`,
    ];
    const optional: Array<[string, string | undefined]> = [
      ["--thread-id", opts.threadId],
      ["--user-id", opts.userId],
      ["--user-id-alt", opts.userIdAlt],
      ["--chat-type", opts.chatType],
      ["--parent-chat-id", opts.parentChatId],
      ["--guild-id", opts.guildId],
      ["--notifier-profile", opts.notifierProfile],
      ["--delivery-mode", opts.deliveryMode],
    ];
    for (const [flag, value] of optional) {
      if (value) {
        assertNoLeadingDash(value, flag);
        args.push(`${flag}=${value}`);
      }
    }
    args.push(taskId);
    return this.runner(this.binPath, args);
  }

  async listKanbanNotify(boardSlug: string, taskId?: string): Promise<unknown> {
    assertSafeSlug(boardSlug);
    const args = ["kanban", "--board", boardSlug, "notify-list", "--json"];
    if (taskId) {
      assertSafeSlug(taskId);
      args.push(taskId);
    }
    return this.runJsonWithFallback(
      args,
      args.filter((a) => a !== "--json"),
    );
  }

  async unsubscribeKanbanNotify(
    boardSlug: string,
    taskId: string,
    opts: { platform: string; chatId: string; threadId?: string },
  ): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    assertNoLeadingDash(opts.platform, "notify platform");
    assertNoLeadingDash(opts.chatId, "notify chat id");
    const args = [
      "kanban",
      "--board",
      boardSlug,
      "notify-unsubscribe",
      `--platform=${opts.platform}`,
      `--chat-id=${opts.chatId}`,
    ];
    if (opts.threadId) args.push(`--thread-id=${opts.threadId}`);
    args.push(taskId);
    return this.runner(this.binPath, args);
  }

  /** Creates a board (never switches the CLI's active board). */
  async createKanbanBoard(
    slug: string,
    opts?: { name?: string; description?: string; icon?: string; color?: string; defaultWorkdir?: string },
  ): Promise<{ stdout: string }> {
    assertSafeSlug(slug);
    const args = ["kanban", "boards", "create", slug];
    if (opts?.name) args.push(`--name=${opts.name}`);
    if (opts?.description) args.push(`--description=${opts.description}`);
    if (opts?.icon) args.push(`--icon=${opts.icon}`);
    if (opts?.color) args.push(`--color=${opts.color}`);
    if (opts?.defaultWorkdir) args.push(`--default-workdir=${opts.defaultWorkdir}`);
    return this.runner(this.binPath, args);
  }

  async renameKanbanBoard(slug: string, name: string): Promise<{ stdout: string }> {
    assertSafeSlug(slug);
    assertNoLeadingDash(name, "board name");
    return this.runner(this.binPath, ["kanban", "boards", "rename", slug, name]);
  }

  /** Sets (or clears, when omitted) a board's default workspace path. */
  async setKanbanBoardWorkdir(slug: string, path?: string): Promise<{ stdout: string }> {
    assertSafeSlug(slug);
    const args = ["kanban", "boards", "set-default-workdir", slug];
    if (path) args.push(path);
    return this.runner(this.binPath, args);
  }

  /** Archives a board (recoverable; never hard-deletes). */
  async archiveKanbanBoard(slug: string): Promise<{ stdout: string }> {
    assertSafeSlug(slug);
    return this.runner(this.binPath, ["kanban", "boards", "rm", slug]);
  }

  /** Exports a board to a .tar.gz at a server-local path (caller guards the path). */
  async exportKanbanBoard(slug: string, outputPath: string): Promise<{ stdout: string }> {
    assertSafeSlug(slug);
    return this.runner(this.binPath, ["kanban", "boards", "export", slug, "-o", outputPath]);
  }

  /** Imports a board archive as a NEW board (never overwrites). */
  async importKanbanBoard(archivePath: string, asSlug?: string): Promise<{ stdout: string }> {
    const args = ["kanban", "boards", "import"];
    if (asSlug) {
      assertSafeSlug(asSlug);
      args.push(`--as=${asSlug}`);
    }
    args.push(archivePath);
    return this.runner(this.binPath, args);
  }

  /** Integrity check + narrow index-rebuild repair (fail-closed upstream). */
  async repairKanbanBoard(boardSlug: string): Promise<unknown> {
    assertSafeSlug(boardSlug);
    return this.runJsonWithFallback(
      ["kanban", "--board", boardSlug, "repair", "--json"],
      ["kanban", "--board", boardSlug, "repair"],
      { mutating: true },
    );
  }

  /** Retention sweep for terminal-task events/logs (destructive; owner-gated route). */
  async gcKanbanBoard(
    boardSlug: string,
    opts?: { eventRetentionDays?: number; logRetentionDays?: number },
  ): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    const args = ["kanban", "--board", boardSlug, "gc"];
    if (opts?.eventRetentionDays !== undefined)
      args.push(`--event-retention-days=${Math.max(0, Math.trunc(opts.eventRetentionDays))}`);
    if (opts?.logRetentionDays !== undefined)
      args.push(`--log-retention-days=${Math.max(0, Math.trunc(opts.logRetentionDays))}`);
    return this.runner(this.binPath, args);
  }
}
