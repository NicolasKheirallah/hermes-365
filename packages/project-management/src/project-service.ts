import { randomUUID } from "node:crypto";
import type { ProjectContext } from "@hermes365/contracts";
import type { Hermes365Store } from "@hermes365/persistence";
import type { HermesCliBridge } from "./hermes-cli-bridge.js";

export class ProjectService {
  constructor(
    private readonly store: Hermes365Store,
    private readonly cliBridge: HermesCliBridge,
  ) {}

  listProjects(): ProjectContext[] {
    return this.store.listProjects();
  }

  resolveByTeamsChannel(channelId: string): ProjectContext | null {
    return this.store.getProjectByTeamsChannel(channelId);
  }

  /** Single-flight guard: concurrent GET-triggered and POST imports share one run. */
  private importInFlight: Promise<ProjectContext[]> | null = null;

  /**
   * Idempotently imports existing local Hermes projects without moving or modifying files.
   * Concurrent callers (GET-triggered sync + explicit POST /import-hermes)
   * share a single in-flight import so they cannot both read "no previous
   * row" and mint different UUIDs for the same slug.
   */
  async importFromHermes(): Promise<ProjectContext[]> {
    if (this.importInFlight) return this.importInFlight;
    this.importInFlight = this.doImportFromHermes().finally(() => {
      this.importInFlight = null;
    });
    return this.importInFlight;
  }

  private async doImportFromHermes(): Promise<ProjectContext[]> {
    const discovered = await this.cliBridge.listProjects();
    const existingBySlug = new Map(this.store.listProjects().map((p) => [p.hermesProjectSlug ?? p.slug, p]));

    // Resolve each Hermes project's bound Kanban board via the board's
    // project_id binding (hermes project bind-board). Projects without a
    // binding stay unbound (null). Never silently point every project at
    // the "default" board, which would show one project's tasks everywhere.
    const boards = await this.cliBridge.listKanbanBoards().catch(() => []);
    const boardByProjectId = new Map<string, string>();
    for (const board of boards) {
      if (board.projectId) boardByProjectId.set(board.projectId, board.slug);
    }

    const imported: ProjectContext[] = [];
    const now = new Date().toISOString();

    for (const item of discovered) {
      const safeSlug = item.slug.toLowerCase().replace(/[^a-z0-9-]/g, "-");
      const prev = existingBySlug.get(item.slug) ?? existingBySlug.get(safeSlug);

      const hermesProjectId = await this.cliBridge
        .showProject(item.slug)
        .then((show) => show.projectId)
        .catch(() => null);
      const boundBoard = hermesProjectId ? (boardByProjectId.get(hermesProjectId) ?? null) : null;
      // Hermes binding is authoritative when present. Without one, keep a
      // manually chosen non-default board from an earlier import/settings
      // edit; a legacy stored "default" is not a binding, so drop it to null.
      const hermesKanbanBoard =
        boundBoard ?? (prev?.hermesKanbanBoard && prev.hermesKanbanBoard !== "default" ? prev.hermesKanbanBoard : null);

      // Only stamp updatedAt when something actually changed; re-imports on
      // every GET must not churn timestamps (or downstream refresh storms).
      const changed = !prev || prev.name !== item.name || prev.hermesKanbanBoard !== hermesKanbanBoard;
      const project: ProjectContext = prev
        ? { ...prev, name: item.name, hermesKanbanBoard, updatedAt: changed ? now : prev.updatedAt }
        : {
            id: randomUUID(),
            slug: safeSlug,
            name: item.name,
            description: `Imported from local Hermes project (${item.folderCount} folder(s))`,
            status: "active",
            priority: "medium",
            hermesProjectSlug: item.slug,
            hermesKanbanBoard,
            teamsChannelId: null,
            teamsTeamId: null,
            localWorkspacePath: null,
            gitRepoPath: null,
            sharepointSiteId: null,
            plannerPlanId: null,
            approvalPolicy: "standard",
            chiefAgentSlug: "chief-of-staff",
            createdAt: now,
            updatedAt: now,
          };

      imported.push(project);
    }

    // All-or-nothing write: a UNIQUE failure mid-loop must not leave a
    // half-imported set behind. Re-read inside the transaction and merge
    // only the import-managed fields (name, board binding) onto the
    // freshest row: the snapshot above predates the awaited CLI calls, so
    // a concurrent PATCH/archive in that window must not be overwritten
    // or resurrected by stale data.
    return this.store.withTransaction(() => {
      const freshBySlug = new Map(
        this.store.listProjects().map((p) => [p.hermesProjectSlug ?? p.slug, p] as const),
      );
      const merged: ProjectContext[] = [];
      for (const project of imported) {
        const fresh = freshBySlug.get(project.hermesProjectSlug ?? project.slug) ?? freshBySlug.get(project.slug);
        if (!fresh) {
          this.store.upsertProject(project);
          merged.push(project);
          continue;
        }
        const changed = fresh.name !== project.name || fresh.hermesKanbanBoard !== project.hermesKanbanBoard;
        const row: ProjectContext = {
          ...fresh,
          name: project.name,
          hermesKanbanBoard: project.hermesKanbanBoard,
          updatedAt: changed ? now : fresh.updatedAt,
        };
        this.store.upsertProject(row);
        merged.push(row);
      }
      return merged;
    });
  }

  upsertProject(input: Omit<ProjectContext, "id" | "createdAt" | "updatedAt"> & { id?: string }): ProjectContext {
    const now = new Date().toISOString();
    const project: ProjectContext = {
      ...input,
      id: input.id ?? randomUUID(),
      createdAt: now,
      updatedAt: now,
    };
    return this.store.upsertProject(project);
  }
}
