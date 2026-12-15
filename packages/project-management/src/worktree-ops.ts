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
}
