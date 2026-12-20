import { sanitizeForTeams } from "@hermes365/auth";
import type { AgentProfile } from "@hermes365/contracts";
import type { Hermes365Store } from "@hermes365/persistence";
import type { BotActivityResponse, TeamsActivity } from "./bot-handler.js";
import { buildApprovalCard, buildApprovalDecisionReceiptCard, buildUnfurledEntityCard } from "./cards.js";

export interface SearchAndUnfurlDeps {
  store: Hermes365Store;
  getProfiles: () => AgentProfile[];
  publicBaseUrl: string;
  isOwner: (oid: string) => boolean;
  onEvent?: (event: { type: string; payload: Record<string, unknown> }) => void;
}

/**
 * Handles Teams `composeExtension/query` (Search Message Extension) for `searchHermes`.
 * Searches Hermes projects, agent profiles, active runs, and pending approvals.
 */
export function handleSearchMessageExtension(
  deps: SearchAndUnfurlDeps,
  value: Record<string, unknown> | undefined,
): BotActivityResponse {
  const params = Array.isArray(value?.parameters) ? (value.parameters as Array<{ name?: string; value?: string }>) : [];
  const rawQuery = String(params[0]?.value ?? "")
    .trim()
    .toLowerCase();

  const attachments: Array<Record<string, unknown>> = [];

  // 1. Projects
  const projects = deps.store.listProjects();
  for (const p of projects) {
    if (
      !rawQuery ||
      p.name.toLowerCase().includes(rawQuery) ||
      p.slug.toLowerCase().includes(rawQuery) ||
      p.description.toLowerCase().includes(rawQuery)
    ) {
      const url = `${deps.publicBaseUrl}/app/projects/${encodeURIComponent(p.slug)}`;
      const card = buildUnfurledEntityCard({
        kind: "Project",
        title: p.name,
        subtitle: `Slug: ${p.slug} · Status: ${p.status} · Priority: ${p.priority}`,
        description: p.description || "Registered Hermes 365 project.",
        webUrl: url,
      });
      attachments.push({
        contentType: "application/vnd.microsoft.card.adaptive",
        content: card,
        preview: {
          contentType: "application/vnd.microsoft.card.hero",
          content: { title: `[Project] ${p.name}`, subtitle: `${p.slug} · ${p.status}` },
        },
      });
    }
    if (attachments.length >= 10) break;
  }

  // 2. Agent Profiles
  if (attachments.length < 10) {
    for (const agent of deps.getProfiles()) {
      if (
        !rawQuery ||
        agent.displayName.toLowerCase().includes(rawQuery) ||
        agent.slug.toLowerCase().includes(rawQuery) ||
        (agent.sectionName ?? "").toLowerCase().includes(rawQuery)
      ) {
        const url = `${deps.publicBaseUrl}/app/agents/${encodeURIComponent(agent.slug)}`;
        const card = buildUnfurledEntityCard({
          kind: "Agent",
          title: agent.displayName,
          subtitle: `${agent.slug}${agent.model ? ` · ${agent.model}` : ""}`,
          description: agent.sectionName ? `Group: ${agent.sectionName}` : "Hermes Agent Profile",
          webUrl: url,
        });
        attachments.push({
          contentType: "application/vnd.microsoft.card.adaptive",
          content: card,
          preview: {
            contentType: "application/vnd.microsoft.card.hero",
            content: { title: `[Agent] ${agent.displayName}`, subtitle: agent.slug },
          },
        });
      }
      if (attachments.length >= 10) break;
    }
  }

  return {
    status: 200,
    body: {
      composeExtension: {
        type: "result",
        attachmentLayout: "list",
        attachments,
      },
    },
  };
}

/**
 * Handles Teams `composeExtension/queryLink` (Link Unfurling + Loop-ready Adaptive Cards).
 * Unfurls Hermes 365 URLs pointing to runs, approvals, or projects on `publicBaseUrl`.
 */
export function handleLinkUnfurling(
  deps: SearchAndUnfurlDeps,
  value: Record<string, unknown> | undefined,
): BotActivityResponse {
  const urlStr = typeof value?.url === "string" ? value.url.trim() : "";
  if (!urlStr) {
    return { status: 200, body: { composeExtension: { type: "result", attachmentLayout: "list", attachments: [] } } };
  }

  let parsed: URL;
  let expectedOrigin: string;
  try {
    parsed = new URL(urlStr);
    expectedOrigin = new URL(deps.publicBaseUrl).origin;
  } catch {
    return { status: 200, body: { composeExtension: { type: "result", attachmentLayout: "list", attachments: [] } } };
  }

  if (parsed.origin !== expectedOrigin) {
    return { status: 200, body: { composeExtension: { type: "result", attachmentLayout: "list", attachments: [] } } };
  }

  const path = parsed.pathname;
  let card = buildUnfurledEntityCard({
    kind: "Hermes 365",
    title: "Hermes 365 Workspace",
    subtitle: path,
    description: "Local-first Hermes Agent collaboration workspace.",
    webUrl: urlStr,
  });

  const projectMatch = /^\/app\/projects\/([^/]+)/.exec(path);
  const approvalMatch = /^\/app\/approvals\/([^/]+)/.exec(path);
  const runMatch = /^\/app\/runs\/([^/]+)/.exec(path);

  if (projectMatch?.[1]) {
    const slugOrId = decodeURIComponent(projectMatch[1]);
    const proj = deps.store.listProjects().find((p) => p.slug === slugOrId || p.id === slugOrId);
    if (proj) {
      card = buildUnfurledEntityCard({
        kind: "Project",
        title: proj.name,
        subtitle: `Slug: ${proj.slug} · Status: ${proj.status} · Priority: ${proj.priority}`,
        description: proj.description || "Hermes 365 Project",
        webUrl: urlStr,
      });
    }
  } else if (approvalMatch?.[1]) {
    const approvalId = decodeURIComponent(approvalMatch[1]);
    const approval = deps.store.getApprovalRequest(approvalId);
    if (approval) {
      card =
        approval.status === "pending"
          ? buildUnfurledEntityCard({
              kind: "Approval (Pending)",
              title: approval.summary,
              subtitle: `Agent: ${approval.profileSlug} · Risk: ${approval.riskLevel.toUpperCase()}`,
              description: `Target: ${approval.resourceTarget}`,
              webUrl: urlStr,
            })
          : buildApprovalDecisionReceiptCard(approval);
    }
  } else if (runMatch?.[1]) {
    const runId = decodeURIComponent(runMatch[1]);
    const profile = parsed.searchParams.get("profile") ?? "agent";
    card = buildUnfurledEntityCard({
      kind: "Hermes Run",
      title: `Run ${runId}`,
      subtitle: `Profile: ${profile}`,
      description: "Inspect live execution events, tool calls, and artifacts in Hermes 365.",
      webUrl: urlStr,
    });
  }

  return {
    status: 200,
    body: {
      composeExtension: {
        type: "result",
        attachmentLayout: "list",
        attachments: [
          {
            contentType: "application/vnd.microsoft.card.adaptive",
            content: card,
          },
        ],
      },
    },
  };
}

/**
 * Handles Teams native AI feedback loop (`invoke` with `name: "message/submitAction"`
 * and `value.actionName === "feedback"`).
 */
export function handleFeedbackInvoke(
  deps: SearchAndUnfurlDeps,
  params: {
    activity: TeamsActivity;
    actorOid: string;
    tenantId: string;
    correlationId: string;
  },
): BotActivityResponse {
  const actionValue = (params.activity.value?.actionValue as Record<string, unknown> | undefined) ?? {};
  const reaction =
    actionValue.reaction === "like" || actionValue.reaction === "dislike" ? actionValue.reaction : "unknown";
  let comment = "";
  if (typeof actionValue.feedback === "string") {
    try {
      const parsed = JSON.parse(actionValue.feedback) as { feedbackText?: string };
      comment = sanitizeForTeams(parsed.feedbackText ?? "").slice(0, 1000);
    } catch {
      comment = sanitizeForTeams(actionValue.feedback).slice(0, 1000);
    }
  }
  const replyToId = params.activity.replyToId ?? params.activity.id ?? "unknown";

  const feedbackStore = deps.store as unknown as {
    recordBotFeedback?: (input: { activityId: string; reaction: string; comment: string; actorOid: string }) => void;
  };
  if (typeof feedbackStore.recordBotFeedback === "function") {
    feedbackStore.recordBotFeedback({
      activityId: replyToId,
      reaction,
      comment,
      actorOid: params.actorOid,
    });
  }

  deps.store.appendAuditEvent({
    correlationId: params.correlationId,
    actorOid: params.actorOid,
    tenantId: params.tenantId,
    action: "teams.bot_feedback",
    target: replyToId,
    outcome: "allowed",
    metadata: { reaction, hasComment: Boolean(comment) },
  });

  deps.onEvent?.({
    type: "teams.bot_feedback",
    payload: { activityId: replyToId, reaction, comment, actorOid: params.actorOid },
  });

  return { status: 200, body: {} };
}

/**
 * Handles Adaptive Card Universal Action `adaptiveCard/action` refresh invoke
 * (`verb: "h365_approval_refresh"`), returning a fresh receipt card when decided
 * or role-appropriate view when still pending.
 */
export function handleApprovalCardRefresh(
  deps: SearchAndUnfurlDeps,
  params: { approvalId: string; actorOid: string },
): BotActivityResponse {
  const approval = deps.store.getApprovalRequest(params.approvalId);
  if (!approval) {
    return {
      status: 200,
      body: {
        statusCode: 404,
        type: "application/vnd.microsoft.error",
        value: { code: "NotFound", message: "Approval request not found." },
      },
    };
  }

  const card =
    approval.status !== "pending"
      ? buildApprovalDecisionReceiptCard(approval)
      : deps.isOwner(params.actorOid)
        ? buildApprovalCard({
            approval,
            deepLinkUrl: `${deps.publicBaseUrl}/app/approvals/${approval.id}`,
            useUniversalActions: true,
          })
        : buildUnfurledEntityCard({
            kind: "Approval (Owner Required)",
            title: approval.summary,
            subtitle: `Agent: ${approval.profileSlug} · Risk: ${approval.riskLevel.toUpperCase()}`,
            description: "Pending workspace owner decision.",
            webUrl: `${deps.publicBaseUrl}/app/approvals/${approval.id}`,
          });

  return {
    status: 200,
    body: {
      statusCode: 200,
      type: "application/vnd.microsoft.card.adaptive",
      value: card,
    },
  };
}
