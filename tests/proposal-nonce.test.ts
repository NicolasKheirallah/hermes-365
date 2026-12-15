import { afterEach, describe, expect, it } from "vitest";
import { AllowlistPolicy } from "@hermes365/auth";
import type { HermesGatewayClient } from "@hermes365/hermes-client";
import { Hermes365Store } from "@hermes365/persistence";
import { TeamsBotHandler } from "@hermes365/teams-adapter";

const tenantId = "11111111-1111-1111-1111-111111111111";
const ownerOid = "33333333-3333-3333-3333-333333333333";
const viewerOid = "44444444-4444-4444-4444-444444444444";
const collaboratorOid = "55555555-5555-5555-5555-555555555555";

const stores: Hermes365Store[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});

function buildBot(opts?: { sendFails?: boolean }) {
  const store = new Hermes365Store(":memory:");
  stores.push(store);
  const sent: Array<Record<string, unknown>> = [];

  const hermesClient = {
    createRun: async () => {
      throw new Error("not used in proposal paths");
    },
    streamRunEvents: async function* () {
      // not used in proposal paths
    },
    getRun: async () => {
      throw new Error("not used in proposal paths");
    },
    submitClarification: async () => undefined,
    submitApproval: async () => undefined,
    probeCapabilities: async () => ({ gatewayReachable: true, hermesVersion: "0.23.1" }),
  } as unknown as HermesGatewayClient;

  const handler = new TeamsBotHandler({
    store,
    allowlist: new AllowlistPolicy({
      allowedTenantId: tenantId,
      allowedUserOids: [ownerOid, viewerOid, collaboratorOid],
    }),
    hermesClient,
    getProfiles: () => [
      {
        slug: "chief-of-staff",
        displayName: "Chief of Staff",
        description: "",
        sectionId: null,
        sectionName: null,
        model: null,
        provider: null,
        skills: [],
        status: "idle",
        isChiefOfStaff: true,
        activeRunCount: 0,
      },
    ],
    defaultChiefOfStaffSlug: "chief-of-staff",
    proactiveSender: {
      async send(msg) {
        if (opts?.sendFails) throw new Error("connector down");
        sent.push(msg as unknown as Record<string, unknown>);
        return { activityId: "act-1" };
      },
    },
    publicBaseUrl: "https://mac.tailnet.ts.net",
    approvalTtlSeconds: 3600,
    resolveRole: (oid) => (oid === viewerOid ? "viewer" : oid === collaboratorOid ? "collaborator" : "owner"),
  });

  return { store, handler, sent };
}

async function issueAndExtractNonce(
  bot: ReturnType<typeof buildBot>,
  proposalId: string,
  opts: { ttlSeconds?: number } = {},
): Promise<string> {
  await bot.handler.issueProjectProposalCard({
    proposalId,
    name: "Alpha Project",
    objectives: "Ship the alpha milestone",
    recommendedAgents: ["chief-of-staff"],
    conversationId: "conv-9",
    serviceUrl: "https://smba.trafficmanager.net/teams",
    ttlSeconds: opts.ttlSeconds,
  });
  const card = bot.sent[bot.sent.length - 1]?.card as {
    actions: Array<{ data: Record<string, unknown> }>;
  };
  const nonce = card.actions[0]?.data.nonce;
  expect(typeof nonce).toBe("string");
  expect((nonce as string).length).toBeGreaterThanOrEqual(16);
  return nonce as string;
}

function decisionActivity(id: string, proposalId: string, decision: string, nonce: string) {
  return {
    id,
    type: "message",
    serviceUrl: "https://smba.trafficmanager.net/teams",
    text: "",
    from: { id: "u1", aadObjectId: ownerOid },
    conversation: { id: "conv-9", tenantId },
    channelData: {
      tenant: { id: tenantId },
      channel: { id: "19:chan@thread" },
      team: { id: "team-1" },
    },
    value: {
      action: "h365_project_proposal",
      proposalId,
      decision,
      nonce,
      name: "Alpha Project",
      objectives: "Ship the alpha milestone",
      recommendedAgents: "chief-of-staff",
    },
  };
}

describe("project proposal nonce (issue → single-use consume)", () => {
  it("happy path: issued card nonce approves, provisions once, and marks the proposal consumed", async () => {
    const bot = buildBot();
    const nonce = await issueAndExtractNonce(bot, "prop-1");

    const stored = bot.store.getProjectProposal("prop-1");
    expect(stored?.slug).toBe("alpha-project");
    expect(stored?.consumedAt).toBeNull();

    const res = await bot.handler.handleActivity(decisionActivity("act-approve-1", "prop-1", "approved", nonce));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("project_provisioned");
    expect(res.body.slug).toBe("alpha-project");

    expect(bot.store.listProjects().map((p) => p.slug)).toEqual(["alpha-project"]);
    expect(bot.store.getProjectProposal("prop-1")?.consumedAt).not.toBeNull();
    const audit = bot.store.listAuditEvents(10);
    expect(audit.some((e) => e.action === "project.provision_from_proposal" && e.outcome === "allowed")).toBe(true);
  });

  it("wrong nonce is rejected (no provisioning, proposal not consumed, denial audited)", async () => {
    const bot = buildBot();
    await issueAndExtractNonce(bot, "prop-2");

    const res = await bot.handler.handleActivity(
      decisionActivity("act-approve-2", "prop-2", "approved", "wrong-nonce-value-0000000000"),
    );
    expect(res.status).toBe(403);
    expect(res.body.status).toBe("proposal_nonce_rejected");
    expect(bot.store.listProjects()).toEqual([]);
    expect(bot.store.getProjectProposal("prop-2")?.consumedAt).toBeNull();

    const denied = bot.store.listAuditEvents(10).find((e) => e.outcome === "denied");
    expect(denied?.action).toBe("project.provision_from_proposal");
    expect(JSON.stringify(denied?.metadata)).toContain("proposal_nonce_mismatch");
  });

  it("expired nonce is rejected even when correct", async () => {
    const bot = buildBot();
    const nonce = await issueAndExtractNonce(bot, "prop-3", { ttlSeconds: -60 });

    const res = await bot.handler.handleActivity(decisionActivity("act-approve-3", "prop-3", "approved", nonce));
    expect(res.status).toBe(403);
    expect(res.body.status).toBe("proposal_nonce_rejected");
    expect(bot.store.listProjects()).toEqual([]);
    expect(bot.store.getProjectProposal("prop-3")?.consumedAt).toBeNull();
    const denied = bot.store.listAuditEvents(10).find((e) => e.outcome === "denied");
    expect(JSON.stringify(denied?.metadata)).toContain("proposal_nonce_expired");
  });

  it("replay after consume is rejected (single-use)", async () => {
    const bot = buildBot();
    const nonce = await issueAndExtractNonce(bot, "prop-4");

    const first = await bot.handler.handleActivity(decisionActivity("act-approve-4a", "prop-4", "approved", nonce));
    expect(first.body.status).toBe("project_provisioned");

    const replay = await bot.handler.handleActivity(decisionActivity("act-approve-4b", "prop-4", "approved", nonce));
    expect(replay.status).toBe(403);
    expect(replay.body.status).toBe("proposal_nonce_rejected");
    expect(bot.store.listProjects()).toHaveLength(1);
    const denied = bot.store.listAuditEvents(10).find((e) => e.outcome === "denied");
    expect(JSON.stringify(denied?.metadata)).toContain("proposal_nonce_already_used");
  });

  it("declining with a valid nonce consumes it, so a later approve replay is rejected", async () => {
    const bot = buildBot();
    const nonce = await issueAndExtractNonce(bot, "prop-5");

    const denied = await bot.handler.handleActivity(decisionActivity("act-deny-5", "prop-5", "denied", nonce));
    expect(denied.status).toBe(200);
    expect(denied.body.status).toBe("card_action_recorded");
    expect(bot.store.getProjectProposal("prop-5")?.consumedAt).not.toBeNull();

    const approve = await bot.handler.handleActivity(decisionActivity("act-approve-5", "prop-5", "approved", nonce));
    expect(approve.status).toBe(403);
    expect(approve.body.status).toBe("proposal_nonce_rejected");
    expect(bot.store.listProjects()).toEqual([]);
  });
});

describe("/propose-project slash producer", () => {
  function messageActivity(id: string, text: string, oid: string) {
    return {
      id,
      type: "message",
      serviceUrl: "https://smba.trafficmanager.net/teams",
      text,
      from: { id: "u1", aadObjectId: oid },
      conversation: { id: "conv-9", tenantId },
      channelData: { tenant: { id: tenantId }, channel: { id: "19:chan@thread" } },
    };
  }

  it("collaborator issues a nonce-bound proposal card that an owner can approve end-to-end", async () => {
    const bot = buildBot();
    const res = await bot.handler.handleActivity(
      messageActivity("act-prop-1", "/propose-project Alpha Project", collaboratorOid),
    );
    expect(res.body.status).toBe("command_handled");
    expect(res.body.command).toBe("propose-project");
    const proposalId = String(res.body.proposalId ?? "");
    expect(proposalId).toMatch(/^prop-/);
    expect(bot.store.getProjectProposal(proposalId)).not.toBeNull();

    const card = bot.sent[bot.sent.length - 1]?.card as { actions: Array<{ data: Record<string, unknown> }> };
    const nonce = card.actions[0]?.data.nonce;
    expect(typeof nonce).toBe("string");

    const approveActivity = decisionActivity("act-prop-approve", proposalId, "approved", nonce as string);
    // Slash issuance stores its own objectives text; faithful approval carries it back.
    (approveActivity.value as Record<string, unknown>).objectives =
      "Proposed from Teams chat (routed via chief-of-staff).";
    const approve = await bot.handler.handleActivity(approveActivity);
    expect(approve.body.status).toBe("project_provisioned");
    expect(bot.store.listProjects().some((p) => p.slug === "alpha-project")).toBe(true);
  });

  it("viewer issuance is denied and creates no proposal", async () => {
    const bot = buildBot();
    const res = await bot.handler.handleActivity(
      messageActivity("act-prop-2", "/propose-project Alpha Project", viewerOid),
    );
    expect(res.body.status).toBe("forbidden_role");
    expect(bot.store.listProjects()).toEqual([]);
    expect(JSON.stringify(bot.sent)).toContain("Collaborator role required");
  });

  it("issuance delivery failure audits an error and leaves no proposal row", async () => {
    const bot = buildBot({ sendFails: true });
    const res = await bot.handler.handleActivity(
      messageActivity("act-prop-fail", "/propose-project Alpha Project", collaboratorOid),
    );
    expect(res.body.status).toBe("command_failed");
    const proposalId = String(res.body.proposalId ?? "");
    expect(proposalId).toMatch(/^prop-/);
    expect(bot.store.getProjectProposal(proposalId)).toBeNull();
    const audit = bot.store.listAuditEvents(100);
    expect(audit.some((a) => a.action === "project.proposal_issue" && a.outcome === "error")).toBe(true);
    expect(bot.store.listProjects()).toEqual([]);
  });

  it("bare /propose-project replies with usage", async () => {
    const bot = buildBot();
    const res = await bot.handler.handleActivity(messageActivity("act-prop-3", "/propose-project", collaboratorOid));
    expect(res.body.command).toBe("propose-project");
    expect(JSON.stringify(bot.sent)).toContain("Usage: `/propose-project <project name>`");
  });
});

describe("proposal payload binding", () => {
  it("rejects an owner approval whose name/objectives differ from the issued payload (nonce not burned)", async () => {
    const bot = buildBot();
    const res = await bot.handler.handleActivity({
      id: "act-bind-1",
      type: "message",
      serviceUrl: "https://smba.trafficmanager.net/teams",
      text: "/propose-project Alpha Project",
      from: { id: "u1", aadObjectId: collaboratorOid },
      conversation: { id: "conv-9", tenantId },
      channelData: { tenant: { id: tenantId }, channel: { id: "19:chan@thread" } },
    });
    const proposalId = String(res.body.proposalId ?? "");
    const card = bot.sent[bot.sent.length - 1]?.card as { actions: Array<{ data: Record<string, unknown> }> };
    const nonce = String(card.actions[0]?.data.nonce ?? "");

    const tampered = decisionActivity("act-bind-approve", proposalId, "approved", nonce);
    (tampered.value as Record<string, unknown>).name = "Forged Project";
    const rejected = await bot.handler.handleActivity(tampered);
    expect(rejected.body.status).toBe("proposal_nonce_rejected");
    expect(bot.store.listProjects()).toEqual([]);
    // Mismatch does not burn the nonce: the faithful approve still works.
    expect(bot.store.getProjectProposal(proposalId)?.consumedAt).toBeNull();
    const okActivity = decisionActivity("act-bind-approve2", proposalId, "approved", nonce);
    (okActivity.value as Record<string, unknown>).objectives = "Proposed from Teams chat (routed via chief-of-staff).";
    const ok = await bot.handler.handleActivity(okActivity);
    expect(ok.body.status).toBe("project_provisioned");
  });
});

describe("proposal agents binding + conflict card", () => {
  it("stored recommendedAgents win over card-supplied agents at approval", async () => {
    const bot = buildBot();
    await bot.handler.issueProjectProposalCard({
      proposalId: "prop-agents",
      name: "Alpha Project",
      objectives: "Ship the alpha milestone",
      recommendedAgents: ["docs-writer"],
      conversationId: "conv-9",
      serviceUrl: "https://smba.trafficmanager.net/teams",
    });
    const card = bot.sent[bot.sent.length - 1]?.card as { actions: Array<{ data: Record<string, unknown> }> };
    const nonce = String(card.actions[0]?.data.nonce ?? "");
    // decisionActivity carries recommendedAgents "chief-of-staff"; the stored
    // issuance list (["docs-writer"]) must win for chief derivation.
    const approve = await bot.handler.handleActivity(
      decisionActivity("act-agents-approve", "prop-agents", "approved", nonce),
    );
    expect(approve.body.status).toBe("project_provisioned");
    expect(bot.store.listProjects()[0]?.chiefAgentSlug).toBe("docs-writer");
  });

  it("nonce rejection updates the issued card in place when updateActivity is available", async () => {
    const bot = buildBot();
    const updates: Array<Record<string, unknown>> = [];
    const sender = (bot.handler as unknown as { options: { proactiveSender: Record<string, unknown> } }).options
      .proactiveSender;
    sender.updateActivity = async (params: unknown) => {
      updates.push(params as Record<string, unknown>);
    };
    await bot.handler.issueProjectProposalCard({
      proposalId: "prop-conflict",
      name: "Alpha Project",
      objectives: "Ship the alpha milestone",
      recommendedAgents: ["chief-of-staff"],
      conversationId: "conv-9",
      serviceUrl: "https://smba.trafficmanager.net/teams",
    });
    const rejected = await bot.handler.handleActivity(
      decisionActivity("act-conflict-1", "prop-conflict", "approved", "wrong-nonce-value"),
    );
    expect(rejected.body.status).toBe("proposal_nonce_rejected");
    expect(updates).toHaveLength(1);
    expect(updates[0]?.activityId).toBe("act-1");
    expect(JSON.stringify(updates[0]?.card)).toContain("could not be verified");
  });
});

describe("proposal payload binding empty-field guard", () => {
  it("rejects blanked objectives against a non-empty issued value without burning the nonce", async () => {
    const bot = buildBot();
    await bot.handler.issueProjectProposalCard({
      proposalId: "prop-blank",
      name: "Alpha Project",
      objectives: "Ship the alpha milestone",
      recommendedAgents: ["chief-of-staff"],
      conversationId: "conv-9",
      serviceUrl: "https://smba.trafficmanager.net/teams",
    });
    const card = bot.sent[bot.sent.length - 1]?.card as { actions: Array<{ data: Record<string, unknown> }> };
    const nonce = String(card.actions[0]?.data.nonce ?? "");

    const blanked = decisionActivity("act-blank-1", "prop-blank", "approved", nonce);
    (blanked.value as Record<string, unknown>).objectives = "";
    const rejected = await bot.handler.handleActivity(blanked);
    expect(rejected.body.status).toBe("proposal_nonce_rejected");
    expect(bot.store.getProjectProposal("prop-blank")?.consumedAt).toBeNull();

    const faithful = await bot.handler.handleActivity(decisionActivity("act-blank-2", "prop-blank", "approved", nonce));
    expect(faithful.body.status).toBe("project_provisioned");
  });
});
