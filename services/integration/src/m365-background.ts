import { EntraAgentIdentityClient } from "@hermes365/auth";
import { MicrosoftGraphClient } from "@hermes365/microsoft-graph";
import type { Hermes365Store } from "@hermes365/persistence";
import {
  buildArchitectureProposalCard,
  buildBlockerEscalationCard,
  buildCodeDiffCard,
  buildExecutionProgressCard,
  buildMilestoneCompletionCard,
  buildPullRequestReviewCard,
  buildTaskAssignmentCard,
  type AdaptiveCardPayload,
  type ProactiveSender,
} from "@hermes365/teams-adapter";
import type { IntegrationConfig } from "./config.js";
import { logEvent } from "./logger.js";

/**
 * Acquires an autonomous Microsoft Graph client backed by Microsoft Entra Agent ID
 * when configured (FIC or client_secret + fmi_path). Returns null when unconfigured.
 */
export async function createAutonomousGraphClient(
  config: IntegrationConfig,
  fetchImpl?: typeof fetch,
): Promise<MicrosoftGraphClient | null> {
  const agentClient = new EntraAgentIdentityClient({
    tenantId: config.entraTenantId,
    blueprintId: config.entraAgentBlueprintId ?? "",
    agentIdentityId: config.entraAgentIdentityId ?? "",
    ficAssertionPath: config.entraAgentFicAssertionPath ?? "",
    clientSecret: config.entraAgentClientSecret ?? "",
    fetchImpl,
  });
  if (!agentClient.getStatus().configured) return null;
  const token = await agentClient.acquireAutonomousToken("https://graph.microsoft.com/.default");
  return new MicrosoftGraphClient({ accessToken: token, fetchImpl });
}

/**
 * Renews persisted Graph webhook subscriptions expiring within `renewThresholdMinutes`
 * using the configured Entra Agent ID autonomous Graph client. Safe to call on a timer.
 */
export async function renewExpiringGraphSubscriptions(params: {
  store: Hermes365Store;
  config: IntegrationConfig;
  renewThresholdMinutes?: number;
  extendMinutes?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ checked: number; renewed: number; failed: number }> {
  const subs = params.store.listGraphSubscriptions();
  if (subs.length === 0) return { checked: 0, renewed: 0, failed: 0 };

  const thresholdMs = (params.renewThresholdMinutes ?? 20) * 60_000;
  const extendMs = (params.extendMinutes ?? 60) * 60_000;
  const now = Date.now();
  const expiring = subs.filter((s) => {
    const expMs = Date.parse(s.expirationDateTime);
    return Number.isFinite(expMs) && expMs - now <= thresholdMs;
  });
  if (expiring.length === 0) return { checked: subs.length, renewed: 0, failed: 0 };

  let graph: MicrosoftGraphClient | null = null;
  try {
    graph = await createAutonomousGraphClient(params.config, params.fetchImpl);
  } catch (err) {
    logEvent("warn", "graph.subscription_autorenew_auth_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    return { checked: subs.length, renewed: 0, failed: expiring.length };
  }
  if (!graph) {
    return { checked: subs.length, renewed: 0, failed: 0 };
  }

  let renewed = 0;
  let failed = 0;
  for (const sub of expiring) {
    try {
      const nextExp = new Date(Date.now() + extendMs).toISOString();
      const updated = await graph.renewSubscription(sub.subscriptionId, nextExp);
      params.store.updateGraphSubscriptionExpiration(sub.subscriptionId, updated.expirationDateTime);
      renewed++;
    } catch (err) {
      failed++;
      logEvent("warn", "graph.subscription_autorenew_failed", {
        subscriptionId: sub.subscriptionId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { checked: subs.length, renewed, failed };
}

export type StructuredCardKind =
  | { kind: "task_assignment"; taskId: string; title: string; assignee: string; boardSlug: string }
  | {
      kind: "execution_progress";
      runId: string;
      profileSlug: string;
      stepSummary: string;
      status: "running" | "completed" | "failed";
    }
  | { kind: "architecture_proposal"; title: string; summary: string; risks: string[]; authorSlug: string }
  | {
      kind: "pr_review";
      branchName: string;
      summary: string;
      reviewerSlug: string;
      verdict: "approved" | "changes_requested" | "pending";
      prUrl?: string;
    }
  | { kind: "milestone_completion"; projectName: string; milestone: string; completedCount: number }
  | { kind: "blocker_escalation"; projectName: string; taskId: string; blockerReason: string; ownerAgent: string }
  | { kind: "code_diff"; title: string; language?: string; codeSnippet: string; deepLinkUrl?: string };

/**
 * Builds and dispatches any of the 7 structured Adaptive Card types to a Teams conversation.
 */
export async function dispatchStructuredProjectCard(params: {
  proactiveSender: ProactiveSender;
  conversationId: string;
  serviceUrl: string;
  spec: StructuredCardKind;
}): Promise<{ activityId: string | null } | undefined> {
  let card: AdaptiveCardPayload;
  switch (params.spec.kind) {
    case "task_assignment":
      card = buildTaskAssignmentCard(params.spec);
      break;
    case "execution_progress":
      card = buildExecutionProgressCard(params.spec);
      break;
    case "architecture_proposal":
      card = buildArchitectureProposalCard(params.spec);
      break;
    case "pr_review":
      card = buildPullRequestReviewCard(params.spec);
      break;
    case "milestone_completion":
      card = buildMilestoneCompletionCard(params.spec);
      break;
    case "blocker_escalation":
      card = buildBlockerEscalationCard(params.spec);
      break;
    case "code_diff":
      card = buildCodeDiffCard(params.spec);
      break;
  }
  return params.proactiveSender.send({
    conversationId: params.conversationId,
    serviceUrl: params.serviceUrl,
    card,
  });
}
