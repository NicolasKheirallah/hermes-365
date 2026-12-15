import { realpathSync, statSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import type { Response } from "express";
import type { ProjectContext } from "@hermes365/contracts";
import { SECRET_FILENAME_RE } from "@hermes365/hermes-client";

/**
 * The project's bound Kanban board, or null when unbound. Unbound projects
 * must never fall back to "default": that board belongs to whichever project
 * Hermes bound it to, and showing it everywhere was the "same board for
 * every project" bug. Mutations answer 409; reads return empty results.
 */
export function boundBoardSlug(project: ProjectContext): string | null {
  return project.hermesKanbanBoard ?? null;
}

export function requireBoundBoard(project: ProjectContext, res: Response): string | null {
  const boardSlug = boundBoardSlug(project);
  if (!boardSlug) {
    res.status(409).json({
      error: `No Kanban board is bound to project "${project.slug}". Bind one in Hermes 365 project settings or with: hermes project bind-board ${project.slug} <board>`,
    });
    return null;
  }
  return boardSlug;
}

export interface KanbanFileGuards {
  guardExistingFile: (rawPath: string, maxBytes: number, suffix?: string) => string | null;
  guardNewFileInAllowedRoot: (rawPath: string, suffix?: string) => string | null;
}

/**
 * Factory for the server-local file guards shared by Kanban attachment and
 * board transfer routes. See the guard comments for the containment +
 * secret-basename rules.
 */
export function makeKanbanFileGuards(
  config: { hermesHome: string },
  projectService: { listProjects(): ProjectContext[] },
): KanbanFileGuards {
  /**
   * Server-local file guard for attach / board transfer paths: the realpath
   * must sit under an allowed root (Hermes home, service cwd, or a known
   * project workspace/repo) so API callers cannot read arbitrary files
   * (e.g. /etc/…) into a task attachment or exfiltrate a board anywhere.
   */
  const allowedFileRoots = (): string[] => {
    const roots = [
      config.hermesHome,
      process.cwd(),
      ...projectService
        .listProjects()
        .flatMap((p) => [p.localWorkspacePath, p.gitRepoPath].filter((v): v is string => Boolean(v))),
    ];
    return roots.map((r) => {
      try {
        return realpathSync(r);
      } catch {
        return r;
      }
    });
  };
  const underAllowedRoot = (real: string) =>
    allowedFileRoots().some((root) => real === root || real.startsWith(root + sep));
  // Secret-bearing basenames are refused even inside allowed roots: the
  // service cwd is the repo root (.env lives there) and hermesHome holds
  // per-profile .env/auth.json — attaching either would hand credentials to
  // whoever can read the task. Same denylist the scanners use, plus DB files.
  const isSecretBasename = (name: string) =>
    SECRET_FILENAME_RE.test(name) || /\.(db|sqlite)$/i.test(name) || name.toLowerCase() === "state.db";
  const guardExistingFile = (rawPath: string, maxBytes: number, suffix?: string): string | null => {
    try {
      if (suffix && !rawPath.toLowerCase().endsWith(suffix)) return null;
      const real = realpathSync(rawPath);
      if (isSecretBasename(basename(real))) return null;
      if (!underAllowedRoot(real)) return null;
      const st = statSync(real);
      if (!st.isFile() || st.size > maxBytes) return null;
      return real;
    } catch {
      return null;
    }
  };
  const guardNewFileInAllowedRoot = (rawPath: string, suffix?: string): string | null => {
    try {
      if (suffix && !rawPath.toLowerCase().endsWith(suffix)) return null;
      const parent = realpathSync(dirname(rawPath));
      if (!underAllowedRoot(parent)) return null;
      const name = basename(rawPath);
      if (!name || name === "." || name === ".." || isSecretBasename(name)) return null;
      return join(parent, name);
    } catch {
      return null;
    }
  };

  return { guardExistingFile, guardNewFileInAllowedRoot };
}
