import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Hermes365Store } from "@hermes365/persistence";
import {
  discoverHermesProfiles,
  discoverHermesSkills,
  readHermesSkillContent,
} from "@hermes365/hermes-client";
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
        })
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
        })
      ).toBeNull();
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
      ].join("\n")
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
      "---\nname: Code Review\ndescription: Reviews PR diffs for correctness.\n---\n# Code Review\nCheck edge cases.\n"
    );

    // Profile-scoped skill
    const profileSkillDir = join(fakeHermesHome, "profiles", "chief-of-staff", "skills", "daily-brief");
    mkdirSync(profileSkillDir, { recursive: true });
    writeFileSync(
      join(profileSkillDir, "SKILL.md"),
      "---\nname: Daily Brief\ndescription: Summarizes priorities.\n---\n# Daily Brief\n"
    );

    const skills = discoverHermesSkills({
      hermesHome: fakeHermesHome,
      profileSlug: "chief-of-staff",
    });

    expect(skills.map((s) => `${s.scope}:${s.slug}`)).toEqual([
      "profile:daily-brief",
      "global:code-review",
    ]);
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
      })
    ).toBeNull();
  });
});
