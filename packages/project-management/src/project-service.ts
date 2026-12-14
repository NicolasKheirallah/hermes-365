import { randomUUID } from "node:crypto";
import type { ProjectContext } from "@hermes365/contracts";
import type { Hermes365Store } from "@hermes365/persistence";
import type { HermesCliBridge } from "./hermes-cli-bridge.js";

export class ProjectService {
  constructor(
    private readonly store: Hermes365Store,
    private readonly cliBridge: HermesCliBridge
  ) {}

  listProjects(): ProjectContext[] {
    return this.store.listProjects();
  }

  resolveByTeamsChannel(channelId: string): ProjectContext | null {
    return this.store.getProjectByTeamsChannel(channelId);
  }

  /**
   * Idempotently imports existing local Hermes projects without moving or modifying files.
   */
  async importFromHermes(): Promise<ProjectContext[]> {
    const discovered = await this.cliBridge.listProjects();
    const existingBySlug = new Map(
      this.store.listProjects().map((p) => [p.hermesProjectSlug ?? p.slug, p])
    );

    const imported: ProjectContext[] = [];
    const now = new Date().toISOString();

    for (const item of discovered) {
      const safeSlug = item.slug.toLowerCase().replace(/[^a-z0-9-]/g, "-");
      const prev = existingBySlug.get(item.slug) ?? existingBySlug.get(safeSlug);

      const project: ProjectContext = prev
        ? { ...prev, name: item.name, updatedAt: now }
        : {
            id: randomUUID(),
            slug: safeSlug,
            name: item.name,
            description: `Imported from local Hermes project (${item.folderCount} folder(s))`,
            status: "active",
            priority: "medium",
            hermesProjectSlug: item.slug,
            hermesKanbanBoard: "default",
            teamsChannelId: null,
            teamsTeamId: null,
            localWorkspacePath: null,
            gitRepoPath: null,
            sharepointSiteId: null,
            approvalPolicy: "standard",
            chiefAgentSlug: "chief-of-staff",
            createdAt: now,
            updatedAt: now,
          };

      this.store.upsertProject(project);
      imported.push(project);
    }

    return imported;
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
