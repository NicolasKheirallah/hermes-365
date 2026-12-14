import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type CommandRunner = (
  bin: string,
  args: string[]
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
}

export interface HermesKanbanTask {
  id: string;
  title: string;
  status: string;
  assignee: string | null;
  boardSlug: string;
}

export class HermesCliBridge {
  private readonly binPath: string;
  private readonly runner: CommandRunner;

  constructor(options?: { binPath?: string; runner?: CommandRunner }) {
    this.binPath = options?.binPath ?? "hermes";
    this.runner =
      options?.runner ??
      (async (bin, args) => {
        const { stdout, stderr } = await execFileAsync(bin, args, {
          timeout: 15_000,
          maxBuffer: 2 * 1024 * 1024,
        });
        return { stdout, stderr };
      });
  }

  async listProjects(): Promise<HermesProjectSummary[]> {
    const { stdout } = await this.runner(this.binPath, ["project", "list"]);
    return parseHermesProjectList(stdout);
  }

  async listKanbanBoards(): Promise<HermesKanbanBoardSummary[]> {
    const { stdout } = await this.runner(this.binPath, ["kanban", "boards", "list"]);
    return parseHermesKanbanBoards(stdout);
  }

  async listKanbanTasks(boardSlug = "default"): Promise<HermesKanbanTask[]> {
    assertSafeSlug(boardSlug);
    const { stdout } = await this.runner(this.binPath, [
      "kanban",
      "--board",
      boardSlug,
      "list",
    ]);
    return parseHermesKanbanTasks(stdout, boardSlug);
  }

  async createKanbanTask(params: {
    boardSlug: string;
    title: string;
    body?: string;
    assignee?: string;
  }): Promise<{ stdout: string }> {
    assertSafeSlug(params.boardSlug);
    const args = ["kanban", "--board", params.boardSlug, "create", params.title];
    if (params.body) {
      args.push("--body", params.body);
    }
    if (params.assignee) {
      assertSafeSlug(params.assignee);
      args.push("--assign", params.assignee);
    }
    const { stdout } = await this.runner(this.binPath, args);
    return { stdout };
  }

  async transitionKanbanTask(
    boardSlug: string,
    taskId: string,
    action: "complete" | "block" | "unblock" | "request-review"
  ): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    const { stdout } = await this.runner(this.binPath, [
      "kanban",
      "--board",
      boardSlug,
      action,
      taskId,
    ]);
    return { stdout };
  }

  async launchKanbanSwarm(params: {
    boardSlug: string;
    goal: string;
  }): Promise<{ stdout: string }> {
    assertSafeSlug(params.boardSlug);
    const { stdout } = await this.runner(this.binPath, [
      "kanban",
      "--board",
      params.boardSlug,
      "swarm",
      params.goal,
    ]);
    return { stdout };
  }

  async showKanbanTask(boardSlug: string, taskId: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    return this.runner(this.binPath, ["kanban", "--board", boardSlug, "show", taskId]);
  }

  async assignKanbanTask(
    boardSlug: string,
    taskId: string,
    assignee: string
  ): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    assertSafeSlug(assignee);
    return this.runner(this.binPath, ["kanban", "--board", boardSlug, "assign", taskId, assignee]);
  }

  async commentKanbanTask(
    boardSlug: string,
    taskId: string,
    comment: string
  ): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    return this.runner(this.binPath, ["kanban", "--board", boardSlug, "comment", taskId, comment]);
  }

  async decomposeKanbanTask(boardSlug: string, taskId: string): Promise<{ stdout: string }> {
    assertSafeSlug(boardSlug);
    assertSafeSlug(taskId);
    return this.runner(this.binPath, ["kanban", "--board", boardSlug, "decompose", taskId]);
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

  async setProfileModel(params: {
    profileSlug: string;
    model: string;
    provider?: string;
  }): Promise<void> {
    assertSafeSlug(params.profileSlug);
    if (!/^[a-zA-Z0-9._:/-]+$/.test(params.model)) {
      throw new Error(`Unsafe model identifier rejected: ${params.model}`);
    }
    await this.runner(this.binPath, [
      "-p",
      params.profileSlug,
      "config",
      "set",
      "model.default",
      params.model,
    ]);
    if (params.provider) {
      if (!/^[a-zA-Z0-9._-]+$/.test(params.provider)) {
        throw new Error(`Unsafe provider identifier rejected: ${params.provider}`);
      }
      await this.runner(this.binPath, [
        "-p",
        params.profileSlug,
        "config",
        "set",
        "model.provider",
        params.provider,
      ]);
    }
  }
}

function assertSafeSlug(slug: string): void {
  if (!/^[a-zA-Z0-9._-]+$/.test(slug)) {
    throw new Error(`Unsafe Hermes identifier rejected: ${slug}`);
  }
}

export function parseHermesProjectList(stdout: string): HermesProjectSummary[] {
  const results: HermesProjectSummary[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    const match = /^(\*)?\s*([a-zA-Z0-9._-]+)\s+(.+?)\s+\[(\d+)\s+folder\(s\)\]\s*$/.exec(line);
    if (!match) continue;
    results.push({
      active: match[1] === "*",
      slug: match[2]!,
      name: match[3]!.trim(),
      folderCount: Number(match[4]!),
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
    const slug = parts[0]!.trim();
    const name = parts[1]!.trim();
    const countsRaw = parts[2] ?? "";
    const counts: Record<string, number> = {};
    for (const pair of countsRaw.split(",")) {
      const [k, v] = pair.split("=").map((s) => s.trim());
      if (k && v && !Number.isNaN(Number(v))) {
        counts[k] = Number(v);
      }
    }
    boards.push({ slug, name, counts, current });
  }
  return boards;
}

export function parseHermesKanbanTasks(stdout: string, boardSlug: string): HermesKanbanTask[] {
  const tasks: HermesKanbanTask[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("ID") || trimmed.startsWith("─") || trimmed.startsWith("-")) {
      continue;
    }
    // Supports tabular lines: "<id>  <status>  <assignee>  <title>"
    const parts = trimmed.split(/\s{2,}/);
    if (parts.length >= 3) {
      tasks.push({
        id: parts[0]!,
        status: parts[1]!.toLowerCase(),
        assignee: parts.length >= 4 && parts[2] !== "-" ? parts[2]! : null,
        title: parts.slice(parts.length >= 4 ? 3 : 2).join(" "),
        boardSlug,
      });
    }
  }
  return tasks;
}
