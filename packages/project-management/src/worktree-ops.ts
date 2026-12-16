import type { CommandRunner } from "./hermes-cli-bridge.js";
import { assertNoLeadingDash } from "./guards.js";

/**
 * Git worktree operations extracted from HermesCliBridge (path-boundary
 * planning stays in worktree-guard.ts). Constructed with the shared runner +
 * binPath; the public HermesCliBridge API delegates here so callers and
 * fake-runner test injection stay unchanged. Note add/diff shell out to
 * `git` via the same runner (bin argument "git").
 */
export class HermesWorktreeBridge {
  constructor(
    private readonly binPath: string,
    private readonly runner: CommandRunner,
  ) {}

  /**
   * Lists Hermes-managed worktrees. Always pass the project repo explicitly:
   * without --repo the CLI audits the service process's cwd repo, which is
   * Hermes 365's own checkout, not the project being inspected.
   */
  async listWorktrees(opts?: { repo?: string; json?: boolean; olderThanDays?: number }): Promise<{ stdout: string }> {
    const args = ["worktree", "list"];
    if (opts?.repo) {
      assertNoLeadingDash(opts.repo, "repo path");
      args.push("--repo", opts.repo);
    }
    if (opts?.json) args.push("--json");
    if (opts?.olderThanDays !== undefined) args.push("--older-than", String(Math.max(0, opts.olderThanDays)));
    const { stdout } = await this.runner(this.binPath, args);
    return { stdout };
  }

  /**
   * Reclaims merged trees/branches via `hermes worktree prune`. Dry-run is
   * forced unless the caller explicitly opts into mutation (dryRun:false)
   * from an owner-gated route.
   */
  async pruneWorktrees(opts?: {
    repo?: string;
    json?: boolean;
    dryRun?: boolean;
    olderThanDays?: number;
    treesOnly?: boolean;
    branchesOnly?: boolean;
  }): Promise<{ stdout: string }> {
    const args = ["worktree", "prune"];
    if (opts?.repo) {
      assertNoLeadingDash(opts.repo, "repo path");
      args.push("--repo", opts.repo);
    }
    if (opts?.json) args.push("--json");
    if (opts?.olderThanDays !== undefined) args.push("--older-than", String(Math.max(0, opts.olderThanDays)));
    if (opts?.dryRun !== false) args.push("--dry-run");
    if (opts?.treesOnly) args.push("--trees-only");
    if (opts?.branchesOnly) args.push("--branches-only");
    const { stdout } = await this.runner(this.binPath, args, { timeoutMs: 120_000 });
    return { stdout };
  }

  /** Restores an archived worktree (hermes worktree restore <name>). */
  async restoreWorktree(opts: { name: string; path?: string; repo?: string }): Promise<{ stdout: string }> {
    const name = opts.name.trim();
    if (!name || name.startsWith("-") || /[\s\\]/.test(name)) throw new Error("Invalid worktree archive name");
    const args = ["worktree", "restore", name];
    if (opts.path) {
      assertNoLeadingDash(opts.path, "restore path");
      args.push("--path", opts.path);
    }
    if (opts.repo) {
      assertNoLeadingDash(opts.repo, "repo path");
      args.push("--repo", opts.repo);
    }
    const { stdout } = await this.runner(this.binPath, args, { timeoutMs: 120_000 });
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
}
