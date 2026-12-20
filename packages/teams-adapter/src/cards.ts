/**
 * Teams Adaptive Card builders.
 *
 * Wired in production flows (called from TeamsBotHandler / integration service):
 * buildAgentResponseCard, buildApprovalCard, buildApprovalDecisionReceiptCard,
 * buildProposalProblemCard, buildOfflineCard, buildProjectProposalCard,
 * buildAgentQuestionCard.
 *
 * Library surface for external Hermes-pipeline producers (not yet called by
 * Hermes 365's own flows; exercised by tests so the shapes stay valid):
 * buildTaskAssignmentCard, buildExecutionProgressCard,
 * buildArchitectureProposalCard, buildPullRequestReviewCard,
 * buildMilestoneCompletionCard, buildBlockerEscalationCard.
 * These are exported deliberately, since a future pipeline stage (e.g. a Hermes
 * plugin or discussion orchestrator posting structured cards) can adopt them
 * without new card code. Do not delete as "dead code" without checking for
 * such producers first.
 */
import type { AgentProfile, ApprovalRequest } from "@hermes365/contracts";
import { sanitizeForTeams } from "@hermes365/auth";

export interface AdaptiveCardPayload {
  type: "AdaptiveCard";
  $schema: string;
  version: "1.5";
  body: Array<Record<string, unknown>>;
  actions?: Array<Record<string, unknown>>;
  refresh?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

const SCHEMA_URL = "http://adaptivecards.io/schemas/adaptive-card.json";

export function buildAgentResponseCard(params: {
  agent: Pick<AgentProfile, "slug" | "displayName" | "sectionName" | "model">;
  text: string;
  runId: string;
  deepLinkUrl?: string;
}): AdaptiveCardPayload {
  const safeText = sanitizeForTeams(params.text) || "(No output returned)";
  const metaParts = [params.agent.sectionName, params.agent.model].filter(Boolean);

  const actions: Array<Record<string, unknown>> = [];
  if (params.deepLinkUrl) {
    actions.push({
      type: "Action.OpenUrl",
      title: "Inspect in Hermes 365",
      url: params.deepLinkUrl,
    });
  }

  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    body: [
      {
        type: "TextBlock",
        text: params.agent.displayName,
        weight: "Bolder",
        size: "Medium",
        wrap: true,
      },
      {
        type: "TextBlock",
        text: metaParts.length > 0 ? `Hermes Agent · ${metaParts.join(" · ")}` : `Hermes Agent · ${params.agent.slug}`,
        isSubtle: true,
        size: "Small",
        spacing: "None",
        wrap: true,
      },
      {
        type: "TextBlock",
        text: safeText,
        wrap: true,
        spacing: "Medium",
      },
      {
        type: "TextBlock",
        text: `Run ID: ${params.runId}`,
        isSubtle: true,
        size: "Small",
        spacing: "Medium",
      },
    ],
    actions: actions.length > 0 ? actions : undefined,
  };
}

export function buildApprovalCard(params: {
  approval: ApprovalRequest;
  deepLinkUrl?: string;
  useUniversalActions?: boolean;
  refreshUserIds?: string[];
}): AdaptiveCardPayload {
  const { approval } = params;
  const submit = (title: string, decision: string, choice: string, style?: string) => ({
    type: params.useUniversalActions ? "Action.Execute" : "Action.Submit",
    title,
    ...(params.useUniversalActions ? { verb: "h365_approval" } : {}),
    ...(style ? { style } : {}),
    data: {
      action: "h365_approval",
      approvalId: approval.id,
      nonce: approval.nonce,
      decision,
      choice,
    },
  });
  // Gateway scope buttons only when the prompt offered them (approval.request
  // choices[]); legacy rows without gateway choices keep the simple pair.
  const actions: Array<Record<string, unknown>> = [submit("Approve once", "approved", "once", "positive")];
  if (approval.gatewayChoices.includes("session")) {
    actions.push(submit("Approve for session", "approved", "session"));
  }
  if (approval.gatewayChoices.includes("always")) {
    actions.push(submit("Always approve", "approved", "always"));
  }
  actions.push(submit("Deny", "denied", "deny", "destructive"));

  if (params.deepLinkUrl) {
    actions.push({
      type: "Action.OpenUrl",
      title: "Inspect",
      url: params.deepLinkUrl,
    });
  }

  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    body: [
      {
        type: "TextBlock",
        text: "Approval Required",
        weight: "Bolder",
        size: "Medium",
        color: approval.riskLevel === "critical" || approval.riskLevel === "high" ? "Attention" : "Warning",
      },
      {
        type: "TextBlock",
        text: sanitizeForTeams(approval.summary),
        wrap: true,
        spacing: "Small",
      },
      {
        type: "FactSet",
        facts: [
          { title: "Agent", value: approval.profileSlug },
          { title: "Action", value: approval.actionType },
          ...(approval.command ? [{ title: "Command", value: sanitizeForTeams(approval.command) }] : []),
          { title: "Target", value: sanitizeForTeams(approval.resourceTarget) },
          { title: "Risk", value: approval.riskLevel.toUpperCase() },
          { title: "Expires", value: approval.expiresAt },
        ],
      },
    ],
    actions,
    ...(params.useUniversalActions || (params.refreshUserIds && params.refreshUserIds.length > 0)
      ? {
          refresh: {
            action: {
              type: "Action.Execute",
              title: "Refresh status",
              verb: "h365_approval_refresh",
              data: { approvalId: approval.id },
            },
            ...(params.refreshUserIds && params.refreshUserIds.length > 0 ? { userIds: params.refreshUserIds } : {}),
          },
        }
      : {}),
  };
}

/**
 * Immutable post-decision Adaptive Card replacing Approve/Deny buttons via PUT /activities/{id}.
 */
export function buildApprovalDecisionReceiptCard(approval: ApprovalRequest): AdaptiveCardPayload {
  const isApproved = approval.status === "approved";
  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    body: [
      {
        type: "TextBlock",
        text: isApproved ? "Approval Granted" : `Approval ${approval.status.toUpperCase()}`,
        weight: "Bolder",
        size: "Medium",
        color: isApproved ? "Good" : "Attention",
      },
      {
        type: "TextBlock",
        text: sanitizeForTeams(approval.summary),
        wrap: true,
        spacing: "Small",
      },
      {
        type: "FactSet",
        facts: [
          { title: "Agent", value: approval.profileSlug },
          { title: "Target", value: sanitizeForTeams(approval.resourceTarget) },
          { title: "Decision", value: approval.status.toUpperCase() },
          ...(approval.decisionChoice ? [{ title: "Scope", value: approval.decisionChoice }] : []),
          { title: "Decided At", value: approval.decidedAt ?? new Date().toISOString() },
        ],
      },
    ],
  };
}

export function buildProposalProblemCard(message: string): AdaptiveCardPayload {
  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    body: [
      {
        type: "TextBlock",
        text: "Proposal could not be completed",
        weight: "Bolder",
        size: "Medium",
        color: "Attention",
      },
      {
        type: "TextBlock",
        text: sanitizeForTeams(message),
        wrap: true,
      },
    ],
  };
}

export function buildOfflineCard(reason: string): AdaptiveCardPayload {
  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    body: [
      {
        type: "TextBlock",
        text: "Local Hermes Runtime Unavailable",
        weight: "Bolder",
        size: "Medium",
        color: "Attention",
      },
      {
        type: "TextBlock",
        text: sanitizeForTeams(reason),
        wrap: true,
      },
      {
        type: "TextBlock",
        text: "No work was fabricated or silently discarded. Verify that your Mac is awake and `hermes gateway` is running.",
        isSubtle: true,
        size: "Small",
        wrap: true,
      },
    ],
  };
}

export function buildProjectProposalCard(params: {
  proposalId: string;
  name: string;
  objectives: string;
  recommendedAgents: string[];
  nonce: string;
}): AdaptiveCardPayload {
  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    body: [
      {
        type: "TextBlock",
        text: `Project Proposal: ${sanitizeForTeams(params.name)}`,
        weight: "Bolder",
        size: "Medium",
        wrap: true,
      },
      { type: "TextBlock", text: sanitizeForTeams(params.objectives), wrap: true },
      {
        type: "FactSet",
        facts: [
          { title: "Recommended Agents", value: params.recommendedAgents.join(", ") },
          { title: "Isolation", value: "Dedicated Git worktrees + Standard Guardrails" },
        ],
      },
    ],
    actions: [
      {
        type: "Action.Submit",
        title: "Approve & Provision",
        style: "positive",
        data: {
          action: "h365_project_proposal",
          proposalId: params.proposalId,
          nonce: params.nonce,
          decision: "approved",
          name: params.name,
          objectives: params.objectives,
          recommendedAgents: params.recommendedAgents.join(","),
        },
      },
      {
        type: "Action.Submit",
        title: "Decline",
        data: {
          action: "h365_project_proposal",
          proposalId: params.proposalId,
          nonce: params.nonce,
          decision: "denied",
          name: params.name,
          objectives: params.objectives,
          recommendedAgents: params.recommendedAgents.join(","),
        },
      },
    ],
  };
}

export function buildTaskAssignmentCard(params: {
  taskId: string;
  title: string;
  assignee: string;
  boardSlug: string;
}): AdaptiveCardPayload {
  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    body: [
      { type: "TextBlock", text: "Task Assigned", weight: "Bolder", size: "Medium" },
      { type: "TextBlock", text: sanitizeForTeams(params.title), wrap: true },
      {
        type: "FactSet",
        facts: [
          { title: "Task ID", value: params.taskId },
          { title: "Assignee", value: params.assignee },
          { title: "Kanban Board", value: params.boardSlug },
        ],
      },
    ],
  };
}

export function buildExecutionProgressCard(params: {
  runId: string;
  profileSlug: string;
  stepSummary: string;
  status: string;
}): AdaptiveCardPayload {
  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    body: [
      { type: "TextBlock", text: `Execution Progress · ${params.profileSlug}`, weight: "Bolder", size: "Medium" },
      { type: "TextBlock", text: sanitizeForTeams(params.stepSummary), wrap: true },
      { type: "TextBlock", text: `Run ${params.runId} · ${params.status}`, isSubtle: true, size: "Small" },
    ],
  };
}

export function buildArchitectureProposalCard(params: {
  title: string;
  summary: string;
  risks: string[];
  authorSlug: string;
}): AdaptiveCardPayload {
  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    body: [
      {
        type: "TextBlock",
        text: `Architecture Proposal: ${sanitizeForTeams(params.title)}`,
        weight: "Bolder",
        size: "Medium",
        wrap: true,
      },
      { type: "TextBlock", text: sanitizeForTeams(params.summary), wrap: true },
      {
        type: "FactSet",
        facts: [
          { title: "Author Agent", value: params.authorSlug },
          { title: "Key Risks", value: params.risks.map(sanitizeForTeams).join("; ") || "None noted" },
        ],
      },
    ],
  };
}

export function buildAgentQuestionCard(params: {
  runId: string;
  profileSlug: string;
  question: string;
  /** Canonical-authority prompt identity (clarify.request), when emitted. */
  requestId?: string;
  executionGeneration?: number;
}): AdaptiveCardPayload {
  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    body: [
      { type: "TextBlock", text: `Clarification Requested by ${params.profileSlug}`, weight: "Bolder", size: "Medium" },
      { type: "TextBlock", text: sanitizeForTeams(params.question), wrap: true },
      { type: "Input.Text", id: "clarificationAnswer", placeholder: "Enter your answer...", isMultiline: true },
    ],
    actions: [
      {
        type: "Action.Submit",
        title: "Reply to Agent",
        style: "positive",
        data: {
          action: "h365_clarify",
          runId: params.runId,
          profileSlug: params.profileSlug,
          ...(params.requestId ? { requestId: params.requestId } : {}),
          ...(params.executionGeneration !== undefined ? { executionGeneration: params.executionGeneration } : {}),
        },
      },
    ],
  };
}

export function buildPullRequestReviewCard(params: {
  branchName: string;
  summary: string;
  reviewerSlug: string;
  verdict: "approved" | "changes_requested" | "pending";
}): AdaptiveCardPayload {
  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    body: [
      { type: "TextBlock", text: `Worktree Review · ${params.branchName}`, weight: "Bolder", size: "Medium" },
      { type: "TextBlock", text: sanitizeForTeams(params.summary), wrap: true },
      {
        type: "FactSet",
        facts: [
          { title: "Reviewer", value: params.reviewerSlug },
          { title: "Verdict", value: params.verdict.toUpperCase() },
        ],
      },
    ],
  };
}

export function buildMilestoneCompletionCard(params: {
  projectName: string;
  milestone: string;
  completedCount: number;
}): AdaptiveCardPayload {
  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    body: [
      {
        type: "TextBlock",
        text: `Milestone Completed: ${sanitizeForTeams(params.milestone)}`,
        weight: "Bolder",
        size: "Medium",
        color: "Good",
      },
      {
        type: "FactSet",
        facts: [
          { title: "Project", value: sanitizeForTeams(params.projectName) },
          { title: "Tasks Completed", value: String(params.completedCount) },
        ],
      },
    ],
  };
}

export function buildBlockerEscalationCard(params: {
  projectName: string;
  taskId: string;
  blockerReason: string;
  ownerAgent: string;
}): AdaptiveCardPayload {
  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    body: [
      { type: "TextBlock", text: "Blocker Escalation", weight: "Bolder", size: "Medium", color: "Attention" },
      { type: "TextBlock", text: sanitizeForTeams(params.blockerReason), wrap: true },
      {
        type: "FactSet",
        facts: [
          { title: "Project", value: sanitizeForTeams(params.projectName) },
          { title: "Task", value: params.taskId },
          { title: "Escalated By", value: params.ownerAgent },
        ],
      },
    ],
  };
}

/** Builds a Teams Collaborative Stage View action payload for Adaptive Cards. */
export function buildStageViewAction(params: {
  title: string;
  contentUrl: string;
  entityId: string;
  websiteUrl?: string;
}): Record<string, unknown> {
  return {
    type: "Action.Submit",
    title: params.title,
    data: {
      msteams: {
        type: "invoke",
        value: {
          type: "tab/tabInfoAction",
          tabInfo: {
            contentUrl: params.contentUrl,
            websiteUrl: params.websiteUrl ?? params.contentUrl,
            name: params.title,
            entityId: params.entityId,
          },
        },
      },
    },
  };
}

/**
 * Loop-compatible Adaptive Card for Link Unfurling and Search Message Extensions.
 * Carries `metadata.webUrl` so Teams can render it as a live Loop component.
 */
export function buildUnfurledEntityCard(params: {
  kind: string;
  title: string;
  subtitle: string;
  description: string;
  webUrl: string;
}): AdaptiveCardPayload {
  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    metadata: {
      webUrl: params.webUrl,
    },
    body: [
      {
        type: "TextBlock",
        text: sanitizeForTeams(params.kind).toUpperCase(),
        size: "Small",
        weight: "Bolder",
        isSubtle: true,
      },
      {
        type: "TextBlock",
        text: sanitizeForTeams(params.title),
        weight: "Bolder",
        size: "Medium",
        wrap: true,
        spacing: "Small",
      },
      {
        type: "TextBlock",
        text: sanitizeForTeams(params.subtitle),
        isSubtle: true,
        size: "Small",
        wrap: true,
        spacing: "None",
      },
      {
        type: "TextBlock",
        text: sanitizeForTeams(params.description).slice(0, 1200),
        wrap: true,
        spacing: "Medium",
      },
    ],
    actions: [
      {
        type: "Action.OpenUrl",
        title: "Open in Hermes 365",
        url: params.webUrl,
      },
      buildStageViewAction({
        title: "Open Stage View",
        contentUrl: params.webUrl,
        entityId: `stage-${params.kind.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      }),
    ],
  };
}

/** Adaptive Card with native CodeBlock for diffs, shell commands, or review snippets. */
export function buildCodeDiffCard(params: {
  title: string;
  language?: string;
  codeSnippet: string;
  deepLinkUrl?: string;
}): AdaptiveCardPayload {
  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    body: [
      {
        type: "TextBlock",
        text: sanitizeForTeams(params.title),
        weight: "Bolder",
        size: "Medium",
        wrap: true,
      },
      {
        type: "CodeBlock",
        codeSnippet: sanitizeForTeams(params.codeSnippet).slice(0, 4000),
        language: params.language ?? "PlainText",
      },
    ],
    actions: params.deepLinkUrl
      ? [{ type: "Action.OpenUrl", title: "Inspect Diff", url: params.deepLinkUrl }]
      : undefined,
  };
}

/** Interactive Operations & Status Adaptive Card for /status and /ops. */
export function buildSystemStatusCard(params: {
  gatewayReachable: boolean;
  hermesVersion?: string | null;
  tunnelProvider?: string;
  tunnelConnected?: boolean;
  uptimeMs?: number;
  agentsCount: number;
  activeRunsCount: number;
  pendingApprovalsCount: number;
  alerts?: string[];
  publicBaseUrl?: string;
}): AdaptiveCardPayload {
  const alerts = params.alerts ?? [];
  const statusHeadline = !params.gatewayReachable
    ? "Hermes 365 · Gateway Offline"
    : alerts.length > 0
      ? `Hermes 365 · ${alerts.length} Active Alert(s)`
      : "Hermes 365 · Online";
  const statusColor = !params.gatewayReachable ? "Attention" : alerts.length > 0 ? "Warning" : "Good";
  const uptimeMinutes = params.uptimeMs !== undefined ? Math.floor(Math.max(0, params.uptimeMs) / 60_000) : null;
  const uptimeText =
    uptimeMinutes === null
      ? "—"
      : uptimeMinutes >= 1440
        ? `${Math.floor(uptimeMinutes / 1440)}d ${Math.floor((uptimeMinutes % 1440) / 60)}h`
        : uptimeMinutes >= 60
          ? `${Math.floor(uptimeMinutes / 60)}h ${uptimeMinutes % 60}m`
          : `${uptimeMinutes}m`;

  const facts: Array<{ title: string; value: string }> = [
    {
      title: "Hermes Gateway",
      value: params.gatewayReachable ? `Connected (${sanitizeForTeams(params.hermesVersion ?? "v0.23.1")})` : "Offline",
    },
    {
      title: "Tunnel",
      value: params.tunnelProvider
        ? `${sanitizeForTeams(params.tunnelProvider)} (${params.tunnelConnected ? "connected" : "disconnected"})`
        : "Configured",
    },
    { title: "Uptime", value: uptimeText },
    { title: "Agents", value: String(params.agentsCount) },
    { title: "Active Runs", value: String(params.activeRunsCount) },
    { title: "Pending Approvals", value: String(params.pendingApprovalsCount) },
  ];
  if (alerts.length > 0) {
    facts.push({ title: "Alerts", value: alerts.map((a) => sanitizeForTeams(a)).join(", ") });
  }

  const actions: Array<Record<string, unknown>> = [
    {
      type: "Action.Execute",
      title: "Pause Dispatch",
      verb: "h365_ops",
      data: { action: "h365_ops", op: "pause" },
    },
    {
      type: "Action.Execute",
      title: "Resume Dispatch",
      verb: "h365_ops",
      style: "positive",
      data: { action: "h365_ops", op: "resume" },
    },
    {
      type: "Action.Execute",
      title: "Restart Gateway",
      verb: "h365_ops",
      data: { action: "h365_ops", op: "restart_gateway" },
    },
  ];
  if (params.publicBaseUrl?.startsWith("https://")) {
    actions.push({
      type: "Action.OpenUrl",
      title: "Open Diagnostics",
      url: `${params.publicBaseUrl.replace(/\/+$/, "")}/app/diagnostics`,
    });
  }

  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    body: [
      {
        type: "TextBlock",
        text: statusHeadline,
        weight: "Bolder",
        size: "Medium",
        color: statusColor,
        wrap: true,
      },
      { type: "FactSet", facts },
    ],
    actions,
  };
}

/** Proactive system alert card pushed to the owner on alert transitions. */
export function buildSystemAlertCard(params: {
  alert: string;
  transition: "raised" | "resolved";
  activeAlerts: string[];
  publicBaseUrl?: string;
}): AdaptiveCardPayload {
  const isRaised = params.transition === "raised";
  const label = sanitizeForTeams(params.alert.replace(/_/g, " "));
  return {
    type: "AdaptiveCard",
    $schema: SCHEMA_URL,
    version: "1.5",
    body: [
      {
        type: "TextBlock",
        text: isRaised ? `System Alert Raised: ${label}` : `System Alert Resolved: ${label}`,
        weight: "Bolder",
        size: "Medium",
        color: isRaised ? "Attention" : "Good",
        wrap: true,
      },
      {
        type: "FactSet",
        facts: [
          { title: "Alert Code", value: sanitizeForTeams(params.alert) },
          { title: "State", value: isRaised ? "RAISED" : "RESOLVED" },
          {
            title: "Active Alerts",
            value: params.activeAlerts.length > 0 ? params.activeAlerts.map(sanitizeForTeams).join(", ") : "None",
          },
        ],
      },
    ],
    actions: params.publicBaseUrl?.startsWith("https://")
      ? [
          {
            type: "Action.OpenUrl",
            title: "Open Diagnostics",
            url: `${params.publicBaseUrl.replace(/\/+$/, "")}/app/diagnostics`,
          },
        ]
      : undefined,
  };
}
