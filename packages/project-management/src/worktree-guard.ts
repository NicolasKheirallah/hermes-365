import { existsSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";

export class PathBoundaryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathBoundaryError";
  }
}

/**
 * Verifies that `targetPath` resolves strictly inside `allowedRoot` (blocking `..` traversal
 * and symlinks escaping the project boundary).
 */
export function assertPathWithinRoot(allowedRoot: string, targetPath: string): string {
  const canonicalRoot = existsSync(allowedRoot) ? realpathSync(allowedRoot) : resolve(allowedRoot);
  const candidate = resolve(canonicalRoot, targetPath);
  const canonicalTarget = existsSync(candidate) ? realpathSync(candidate) : candidate;

  if (canonicalTarget !== canonicalRoot && !canonicalTarget.startsWith(canonicalRoot + sep)) {
    throw new PathBoundaryError(
      `Path escapes authorized project root: ${targetPath}`
    );
  }
  return canonicalTarget;
}

export interface WorktreePlan {
  branchName: string;
  worktreePath: string;
  isolated: true;
}

/**
 * Enforces Locked Decision #6: every modifying agent task gets a deterministic isolated
 * Git worktree path and dedicated task branch, never targeting main/master directly.
 */
export function planIsolatedWorktree(params: {
  worktreesRoot: string;
  projectSlug: string;
  taskId: string;
}): WorktreePlan {
  const safeProject = params.projectSlug.replace(/[^a-zA-Z0-9._-]/g, "-");
  const safeTask = params.taskId.replace(/[^a-zA-Z0-9._-]/g, "-");
  if (!safeProject || !safeTask) {
    throw new Error("Invalid projectSlug or taskId for worktree planning.");
  }

  const branchName = `h365/${safeProject}/${safeTask}`;
  const worktreePath = assertPathWithinRoot(
    params.worktreesRoot,
    `${safeProject}/${safeTask}`
  );

  return {
    branchName,
    worktreePath,
    isolated: true,
  };
}
