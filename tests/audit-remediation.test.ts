import { describe, expect, it } from "vitest";
import { loadPersistedUsageTotals } from "../services/integration/src/usage-totals.js";
import { readPersistedTokenUsage } from "../services/integration/src/routes/health.js";
import {
  handlePrReviewAction,
  handleSlashCommand,
  type CardActionsDeps,
  type SlashCommandsDeps,
} from "@hermes365/teams-adapter";

/**
 * Acceptance tests for deep-dive audit remediation (SEC-1, SEC-3).
 * Deps are minimal fakes: the handlers under test only touch the injected
 * store/sender surface exercised here.
 */

const JWT_CANARY = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturepart123456";

describe("audit remediation: slash-command sanitisation (SEC-1)", () => {
  it("/approvals redacts secret-shaped approval summaries before Teams delivery", async () => {
    const sent: Array<{ text?: string }> = [];
    const deps = {
      store: {
        listPendingApprovals: () => [
          {
            id: "appr-1",
            riskLevel: "high",
            summary: `Deploy failed, token ${JWT_CANARY} api_key=CanaryValue98765`,
            profileSlug: "chief-of-staff",
          },
        ],
      },
      hermesClient: {},
      proactiveSender: {
        async send(msg: { text?: string }) {
          sent.push(msg);
          return { activityId: null };
        },
      },
      isOwner: () => true,
      hasCollaboratorRole: () => true,
      issueProjectProposalCard: async () => {
        throw new Error("unused");
      },
    } as unknown as SlashCommandsDeps;

    const res = await handleSlashCommand(deps, {
      cleanedPrompt: "/approvals",
      routedProfileSlug: "chief-of-staff",
      profiles: [],
      conversationId: "conv-1",
      serviceUrl: "https://smba.trafficmanager.net/emea/",
      actorOid: "owner-oid",
      tenantId: "tenant-1",
      correlationId: "corr-1",
    });

    expect(res?.status).toBe(200);
    expect(sent).toHaveLength(1);
    const text = sent[0]?.text ?? "";
    expect(text).not.toContain(JWT_CANARY);
    expect(text).not.toContain("CanaryValue98765");
    expect(text).toContain("[REDACTED_JWT]");
    expect(text).toContain("chief-of-staff");
  });
});

describe("audit remediation: PR-review card action gate (SEC-3)", () => {
  const makeDeps = (collaborator: boolean) => {
    const audits: Array<Record<string, unknown>> = [];
    const events: Array<{ type: string }> = [];
    const deps = {
      store: {
        appendAuditEvent: (e: Record<string, unknown>) => audits.push(e),
      },
      hermesClient: {},
      proactiveSender: {
        async send() {
          return { activityId: null };
        },
      },
      hasCollaboratorRole: () => collaborator,
      onEvent: (e: { type: string }) => events.push(e),
    } as unknown as CardActionsDeps;
    return { deps, audits, events };
  };

  const params = {
    value: { action: "h365_pr_review", decision: "approved", prUrl: "https://example.invalid/pr/1" },
    actorOid: "viewer-oid",
    tenantId: "tenant-1",
    correlationId: "corr-2",
  };

  it("viewer submissions are denied and audited as denied, with no broadcast", () => {
    const { deps, audits, events } = makeDeps(false);
    const res = handlePrReviewAction(deps, params);
    expect(res.status).toBe(403);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.outcome).toBe("denied");
    expect(events).toHaveLength(0);
  });

  it("collaborator with an unknown decision is rejected 400", () => {
    const { deps, audits } = makeDeps(true);
    const res = handlePrReviewAction(deps, {
      ...params,
      value: { ...params.value, decision: "merge-it-now" },
    });
    expect(res.status).toBe(400);
    expect(audits).toHaveLength(0);
  });

  it("collaborator with a valid decision is recorded as allowed", () => {
    const { deps, audits, events } = makeDeps(true);
    const res = handlePrReviewAction(deps, params);
    expect(res.status).toBe(200);
    expect(audits[0]?.outcome).toBe("allowed");
    expect(audits[0]?.action).toBe("h365_pr_review");
    expect(events).toHaveLength(1);
  });
});

describe("audit remediation: corrupt token totals never relabel as measured (TEST-10)", () => {
  const storeWith = (raw: string | null) => ({ getSetting: () => raw });

  it("corrupt JSON loads as zeroed totals marked partial", () => {
    const totals = loadPersistedUsageTotals(storeWith("{not json"));
    expect(totals.runs).toBe(0);
    expect(totals.partial).toBe(true);
  });

  it("shape-invalid JSON (array) loads as partial", () => {
    const totals = loadPersistedUsageTotals(storeWith("[1,2,3]"));
    expect(totals.partial).toBe(true);
    expect(totals.total).toBe(0);
  });

  it("valid blob loads values without partial, and a persisted partial flag survives", () => {
    const ok = loadPersistedUsageTotals(
      storeWith(JSON.stringify({ input: 5, total: 9, runs: 2, updatedAt: "2026-12-15T00:00:00.000Z" })),
    );
    expect(ok.total).toBe(9);
    expect(ok.partial).toBe(false);
    expect(ok.updatedAt).toBe("2026-12-15T00:00:00.000Z");

    const partial = loadPersistedUsageTotals(storeWith(JSON.stringify({ input: 5, total: 9, runs: 2, partial: true })));
    expect(partial.partial).toBe(true);
  });

  it("missing blob loads clean zeros (not partial)", () => {
    const totals = loadPersistedUsageTotals(storeWith(null));
    expect(totals.runs).toBe(0);
    expect(totals.partial).toBeUndefined();
  });

  it("health reader passes partial through and returns null for corrupt JSON", () => {
    expect(readPersistedTokenUsage(storeWith("{broken"))).toBeNull();
    const read = readPersistedTokenUsage(
      storeWith(JSON.stringify({ input: 1, total: 4, runs: 1, partial: true, updatedAt: "2026-12-15T00:00:00.000Z" })),
    );
    expect(read?.partial).toBe(true);
    expect(read?.totalTokens).toBe(4);
  });
});
