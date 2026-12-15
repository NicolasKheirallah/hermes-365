import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Hermes365Store } from "@hermes365/persistence";
import { discoverHermesProfiles, discoverHermesSkills, readHermesSkillContent } from "@hermes365/hermes-client";
import { computeApprovalPayloadHash, generateApprovalNonce } from "@hermes365/auth";

describe("@hermes365/persistence & profile discovery", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enforces activity replay protection and atomic single-use approvals", () => {
    const store = new Hermes365Store(":memory:");
    try {
      expect(store.claimActivityId("act-1")).toBe(true);
      expect(store.claimActivityId("act-1")).toBe(false);

      const nonce = generateApprovalNonce();
      const payloadHash = computeApprovalPayloadHash({
        runId: "run-1",
        profileSlug: "chief-of-staff",
        actionType: "git_merge",
        resourceTarget: "main",
        summary: "Merge feature branch",
      });

      const created = store.createApprovalRequest({
        runId: "run-1",
        profileSlug: "chief-of-staff",
        actionType: "git_merge",
        summary: "Merge feature branch",
        resourceTarget: "main",
        riskLevel: "high",
        payloadHash,
        nonce,
        requestedBy: "chief-of-staff",
        ttlSeconds: 3600,
      });

      expect(store.listPendingApprovals()).toHaveLength(1);

      // Wrong nonce rejected
      expect(
        store.decideApprovalAtomic({
          id: created.id,
          nonce: "wrong-nonce-0000000000000000",
          decision: "approved",
          decidedByOid: "owner-1",
        }),
      ).toBeNull();

      // Valid nonce succeeds once
      const approved = store.decideApprovalAtomic({
        id: created.id,
        nonce,
        expectedPayloadHash: payloadHash,
        decision: "approved",
        decidedByOid: "owner-1",
        reason: "Looks good",
      });
      expect(approved?.status).toBe("approved");
      expect(approved?.decidedByOid).toBe("owner-1");

      // Replay of same nonce fails (atomic single-use)
      expect(
        store.decideApprovalAtomic({
          id: created.id,
          nonce,
          decision: "denied",
          decidedByOid: "owner-1",
        }),
      ).toBeNull();
    } finally {
      store.close();
    }
  });

  it("persists the project Planner plan binding (migration v14) across upserts", () => {
    const store = new Hermes365Store(":memory:");
    try {
      const now = new Date().toISOString();
      const base = {
        id: "proj-plan",
        slug: "planner-proj",
        name: "Planner Proj",
        description: "",
        status: "active" as const,
        priority: "medium" as const,
        hermesProjectSlug: null,
        hermesKanbanBoard: null,
        teamsChannelId: null,
        teamsTeamId: null,
        localWorkspacePath: null,
        gitRepoPath: null,
        sharepointSiteId: null,
        approvalPolicy: "standard" as const,
        chiefAgentSlug: "chief-of-staff",
        createdAt: now,
        updatedAt: now,
      };
      store.upsertProject({ ...base, plannerPlanId: "bound-plan-1" });
      expect(store.listProjects().find((p) => p.id === "proj-plan")?.plannerPlanId).toBe("bound-plan-1");
      // Re-upsert without a binding clears it (full-replace semantics).
      store.upsertProject({ ...base, plannerPlanId: null, updatedAt: new Date().toISOString() });
      expect(store.listProjects().find((p) => p.id === "proj-plan")?.plannerPlanId).toBeNull();
    } finally {
      store.close();
    }
  });

  it("deletes decisions scoped to their project only", () => {
    const store = new Hermes365Store(":memory:");
    try {
      const now = new Date().toISOString();
      for (const [id, slug, name] of [
        ["proj-a", "alpha", "Alpha"],
        ["proj-b", "beta", "Beta"],
      ] as const) {
        store.upsertProject({
          id,
          slug,
          name,
          description: "Test project",
          status: "active",
          priority: "medium",
          hermesProjectSlug: slug,
          hermesKanbanBoard: "default",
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
      }
      const a = store.recordDecision({
        projectId: "proj-a",
        title: "Decision A",
        rationale: "Because A.",
        recordedByOid: "owner-1",
      });
      const b = store.recordDecision({
        projectId: "proj-b",
        title: "Decision B",
        rationale: "Because B.",
        recordedByOid: "owner-1",
      });

      // Cross-project delete must not touch the other project's decision.
      expect(store.deleteDecision("proj-b", a.id)).toBe(false);
      expect(store.listDecisions("proj-a")).toHaveLength(1);

      expect(store.deleteDecision("proj-a", a.id)).toBe(true);
      expect(store.listDecisions("proj-a")).toHaveLength(0);
      expect(store.listDecisions("proj-b")).toHaveLength(1);
      expect(store.listDecisions("proj-b")[0]?.title).toBe("Decision B");

      // Second delete reports not-found instead of silently succeeding.
      expect(store.deleteDecision("proj-a", a.id)).toBe(false);
      expect(store.deleteDecision("proj-b", b.id)).toBe(true);
    } finally {
      store.close();
    }
  });

  it("records per-run token usage in the ledger with project attribution and dedupe", () => {
    const store = new Hermes365Store(":memory:");
    try {
      expect(
        store.recordTokenUsageRun({
          runId: "run-1",
          profileSlug: "builder",
          projectId: "proj-a",
          inputTokens: 100,
          outputTokens: 40,
          cacheReadTokens: 10,
          reasoningTokens: 5,
        }),
      ).toBe(true);
      // Durable dedupe: same run_id never double-counts (even across the
      // in-memory seen-set truncation the aggregates rely on).
      expect(
        store.recordTokenUsageRun({
          runId: "run-1",
          profileSlug: "builder",
          projectId: "proj-a",
          inputTokens: 100,
          outputTokens: 40,
        }),
      ).toBe(false);
      store.recordTokenUsageRun({ runId: "run-2", profileSlug: "builder", projectId: "proj-b", inputTokens: 50 });
      store.recordTokenUsageRun({ runId: "run-3", profileSlug: "chief", inputTokens: 7, outputTokens: 3 });

      const byProject = store.tokenUsageByProject();
      expect(byProject).toHaveLength(3);
      expect(byProject.find((r) => r.projectId === "proj-a")).toMatchObject({
        inputTokens: 100,
        outputTokens: 40,
        totalTokens: 140,
        cacheReadTokens: 10,
        reasoningTokens: 5,
        runs: 1,
      });
      expect(byProject.find((r) => r.projectId === null)?.runs).toBe(1);

      const recent = store.recentTokenUsageRuns(2);
      expect(recent).toHaveLength(2);
      expect(recent.map((r) => r.runId)).toContain("run-3");
    } finally {
      store.close();
    }
  });

  it("queries the token ledger by project, profile, since, and limit", () => {
    const store = new Hermes365Store(":memory:");
    try {
      store.recordTokenUsageRun({ runId: "q-1", profileSlug: "builder", projectId: "proj-a", inputTokens: 10 });
      store.recordTokenUsageRun({ runId: "q-2", profileSlug: "chief", projectId: "proj-a", inputTokens: 20 });
      store.recordTokenUsageRun({ runId: "q-3", profileSlug: "builder", projectId: "proj-b", inputTokens: 30 });
      store.recordTokenUsageRun({ runId: "q-4", profileSlug: "builder", inputTokens: 40 });

      expect(
        store
          .queryTokenUsageRuns({})
          .map((r) => r.runId)
          .sort(),
      ).toEqual(["q-1", "q-2", "q-3", "q-4"]);
      expect(
        store
          .queryTokenUsageRuns({ projectId: "proj-a" })
          .map((r) => r.runId)
          .sort(),
      ).toEqual(["q-1", "q-2"]);
      expect(
        store
          .queryTokenUsageRuns({ profileSlug: "builder" })
          .map((r) => r.runId)
          .sort(),
      ).toEqual(["q-1", "q-3", "q-4"]);
      expect(store.queryTokenUsageRuns({ projectId: "proj-a", profileSlug: "builder" }).map((r) => r.runId)).toEqual([
        "q-1",
      ]);
      expect(store.queryTokenUsageRuns({ sinceIso: "2020-01-01T00:00:00.000Z" })).toHaveLength(4);
      expect(store.queryTokenUsageRuns({ sinceIso: "2999-01-01T00:00:00.000Z" })).toEqual([]);
      expect(store.queryTokenUsageRuns({ limit: 2 })).toHaveLength(2);
      expect(store.queryTokenUsageRuns({ limit: 999_999 })).toHaveLength(4); // clamped, not an error
      expect(store.queryTokenUsageRuns({ projectId: "proj-a" })[0]).toMatchObject({
        profileSlug: expect.any(String),
        totalTokens: expect.any(Number),
      });
    } finally {
      store.close();
    }
  });

  it("groups ledger tokens by model for cost estimation (null bucket for pre-capture rows)", () => {
    const store = new Hermes365Store(":memory:");
    try {
      store.recordTokenUsageRun({
        runId: "m-1",
        profileSlug: "builder",
        model: "model-a",
        inputTokens: 1000,
        outputTokens: 500,
      });
      store.recordTokenUsageRun({
        runId: "m-2",
        profileSlug: "chief",
        model: "model-a",
        inputTokens: 2000,
        outputTokens: 100,
      });
      store.recordTokenUsageRun({ runId: "m-3", profileSlug: "builder", inputTokens: 700, outputTokens: 300 });
      const byModel = store.tokenUsageByModel();
      expect(byModel.find((r) => r.model === "model-a")).toMatchObject({
        inputTokens: 3000,
        outputTokens: 600,
        runs: 2,
      });
      expect(byModel.find((r) => r.model === null)).toMatchObject({ inputTokens: 700, runs: 1 });
      expect(store.queryTokenUsageRuns({ profileSlug: "builder" }).find((r) => r.runId === "m-1")?.model).toBe(
        "model-a",
      );
      expect(store.recentTokenUsageRuns(1)[0]?.model).toBeDefined();
    } finally {
      store.close();
    }
  });

  it("discovers Hermes profiles without ever reading .env or auth.json", () => {
    const fakeHermesHome = mkdtempSync(join(tmpdir(), "hermes-home-"));
    tempDirs.push(fakeHermesHome);

    const cosDir = join(fakeHermesHome, "profiles", "chief-of-staff");
    mkdirSync(join(cosDir, "skills", "daily-brief"), { recursive: true });
    writeFileSync(
      join(cosDir, "profile.yaml"),
      [
        "description: Coordinates specialist agents and prepares daily briefs.",
        "ui_meta:",
        "  hermes-bots:",
        "    title: Chief of Staff",
        "    sectionId: sec-personal-ops",
        "    sectionName: Personal Operations",
      ].join("\n"),
    );
    writeFileSync(join(cosDir, "config.yaml"), "model: deepseek-v4.1-flash\nprovider: ollama\n");
    writeFileSync(join(cosDir, ".env"), "SUPER_SECRET_TOKEN=should_never_be_exposed\n");
    writeFileSync(join(cosDir, "auth.json"), '{"access_token":"secret"}');

    const qaDir = join(fakeHermesHome, "profiles", "hanterill-qa-engineer");
    mkdirSync(qaDir, { recursive: true });
    writeFileSync(join(qaDir, "profile.yaml"), "description: Independent QA reviewer.\n");

    const profiles = discoverHermesProfiles({
      hermesHome: fakeHermesHome,
      chiefOfStaffSlug: "chief-of-staff",
    });

    expect(profiles).toHaveLength(2);
    expect(profiles[0]?.slug).toBe("chief-of-staff");
    expect(profiles[0]?.isChiefOfStaff).toBe(true);
    expect(profiles[0]?.displayName).toBe("Chief of Staff");
    expect(profiles[0]?.sectionName).toBe("Personal Operations");
    expect(profiles[0]?.skills).toEqual(["daily-brief"]);
    expect(JSON.stringify(profiles)).not.toContain("should_never_be_exposed");
  });

  it("discovers global and profile Hermes skills and blocks path traversal on SKILL.md reads", () => {
    const fakeHermesHome = mkdtempSync(join(tmpdir(), "hermes-skills-"));
    tempDirs.push(fakeHermesHome);

    // Global skill nested under a category folder
    const globalSkillDir = join(fakeHermesHome, "skills", "engineering", "code-review");
    mkdirSync(globalSkillDir, { recursive: true });
    writeFileSync(
      join(globalSkillDir, "SKILL.md"),
      "---\nname: Code Review\ndescription: Reviews PR diffs for correctness.\n---\n# Code Review\nCheck edge cases.\n",
    );

    // Profile-scoped skill
    const profileSkillDir = join(fakeHermesHome, "profiles", "chief-of-staff", "skills", "daily-brief");
    mkdirSync(profileSkillDir, { recursive: true });
    writeFileSync(
      join(profileSkillDir, "SKILL.md"),
      "---\nname: Daily Brief\ndescription: Summarizes priorities.\n---\n# Daily Brief\n",
    );

    const skills = discoverHermesSkills({
      hermesHome: fakeHermesHome,
      profileSlug: "chief-of-staff",
    });

    expect(skills.map((s) => `${s.scope}:${s.slug}`)).toEqual(["profile:daily-brief", "global:code-review"]);
    expect(skills[1]?.category).toBe("engineering");
    expect(skills[1]?.description).toBe("Reviews PR diffs for correctness.");

    const detail = readHermesSkillContent({
      hermesHome: fakeHermesHome,
      profileSlug: "chief-of-staff",
      slug: "code-review",
    });
    expect(detail?.content).toContain("Check edge cases.");

    // Traversal attempt returns null
    expect(
      readHermesSkillContent({
        hermesHome: fakeHermesHome,
        profileSlug: "chief-of-staff",
        slug: "../.env",
      }),
    ).toBeNull();
  });
});
