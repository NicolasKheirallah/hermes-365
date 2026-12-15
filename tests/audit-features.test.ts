import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  discoverHermesArtifacts,
  readHermesArtifactContent,
  readHermesMemories,
  writeHermesMemory,
} from "@hermes365/hermes-client";
import { Hermes365Store } from "@hermes365/persistence";

describe("Evidence-based audit features (Memory, Artifacts, Settings, Persistent Discussions)", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reads and writes MEMORY.md safely and excludes secret filenames from artifacts", () => {
    const fakeHome = mkdtempSync(join(tmpdir(), "hermes-mem-art-"));
    tempDirs.push(fakeHome);

    mkdirSync(join(fakeHome, "profiles", "chief-of-staff", "memories"), { recursive: true });
    mkdirSync(join(fakeHome, "artifacts"), { recursive: true });

    const written = writeHermesMemory({
      hermesHome: fakeHome,
      profileSlug: "chief-of-staff",
      fileName: "MEMORY.md",
      content: "# Chief Memory\nPrefer Fluent 2.",
    });
    expect(written?.name).toBe("MEMORY.md");

    const memories = readHermesMemories({
      hermesHome: fakeHome,
      profileSlug: "chief-of-staff",
    });
    expect(memories).toHaveLength(1);
    expect(memories[0]?.content).toContain("Prefer Fluent 2.");

    // Reject disallowed filenames
    expect(
      writeHermesMemory({
        hermesHome: fakeHome,
        profileSlug: "chief-of-staff",
        fileName: ".env",
        content: "NOPE=1",
      }),
    ).toBeNull();

    // Artifacts discovery skips .env and reads safe .md
    writeFileSync(join(fakeHome, "artifacts", "brief.md"), "# Executive Brief\nAll green.");
    writeFileSync(join(fakeHome, "artifacts", ".env"), "SECRET=123");
    writeFileSync(join(fakeHome, "artifacts", "auth.json"), '{"token":"abc"}');

    const artifacts = discoverHermesArtifacts({ hermesHome: fakeHome });
    expect(artifacts.map((a) => a.name)).toEqual(["brief.md"]);
    const [onlyArtifact] = artifacts;
    if (!onlyArtifact) throw new Error("expected exactly one discovered artifact");

    const preview = readHermesArtifactContent({
      hermesHome: fakeHome,
      artifactId: onlyArtifact.id,
    });
    expect(preview?.content).toContain("Executive Brief");
  });

  it("persists app_settings (Chief of Staff) and multi-agent project discussions in SQLite v4", () => {
    const store = new Hermes365Store(":memory:");
    try {
      expect(store.getSetting("chief_of_staff_slug")).toBeNull();
      store.setSetting("chief_of_staff_slug", "architect-lead");
      expect(store.getSetting("chief_of_staff_slug")).toBe("architect-lead");

      const now = new Date().toISOString();
      const proj = store.upsertProject({
        id: "proj-demo-1",
        slug: "demo-proj",
        name: "Demo Project",
        description: "Test project",
        status: "active",
        priority: "medium",
        hermesProjectSlug: null,
        hermesKanbanBoard: null,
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
      });

      const saved = store.saveProjectDiscussion({
        projectId: proj.id,
        topic: "API Design",
        participants: ["chief-of-staff", "qa-engineer"],
        turns: [{ profileSlug: "chief-of-staff", output: "Keep REST contracts strict." }],
        createdByOid: "owner-1",
      });
      expect(saved.id).toBeTruthy();

      const listed = store.listProjectDiscussions(proj.id);
      expect(listed).toHaveLength(1);
      expect(listed[0]?.topic).toBe("API Design");
      expect(listed[0]?.turns[0]?.output).toContain("REST contracts");
    } finally {
      store.close();
    }
  });
});
