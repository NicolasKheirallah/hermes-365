import { randomUUID } from "node:crypto";
import type { AgentProfile } from "@hermes365/contracts";
import { type AllowlistPolicy, AuthorizationError, isAllowedBotServiceUrl } from "@hermes365/auth";
import type { HermesGatewayClient } from "@hermes365/hermes-client";
import type { Hermes365Store } from "@hermes365/persistence";
import type { AdaptiveCardPayload } from "./cards.js";
import { handleProposalDecision, issueProjectProposalCard, type ProposalHandlingDeps } from "./proposal-handling.js";
import {
  deliverSuspendedOutcomeIfTerminal,
  type SuspendedDeliveryDeps,
  type SuspendedDeliveryOutcome,
} from "./suspended-delivery.js";
import { dispatchAndDeliverAsync, type DispatchDeliveryDeps } from "./dispatch-delivery.js";
import type { SlashCommandsDeps } from "./slash-commands.js";
import {
  handleMessageExtensionAction,
  handleMessageExtensionFetchTask,
  type MessageExtensionDeps,
} from "./message-extension-handling.js";
import { handleApprovalAction, type ApprovalActionDeps } from "./approval-action.js";
import {
  handleClarifyAction,
  handlePrReviewAction,
  handleSystemOpsAction,
  type CardActionsDeps,
} from "./card-actions.js";
import { prepareMessageDispatch, type MessageIngressDeps } from "./message-ingress.js";
import {
  handleApprovalCardRefresh,
  handleFeedbackInvoke,
  handleLinkUnfurling,
  handleSearchMessageExtension,
  type SearchAndUnfurlDeps,
} from "./search-and-unfurl.js";
import type { TeamsStreamChunkParams } from "./streaming.js";

export interface TeamsActivity {
  type: string;
  name?: string;
  id?: string;
  text?: string;
  replyToId?: string;
  value?: Record<string, unknown>;
  serviceUrl?: string;
  channelId?: string;
  conversation?: {
    id: string;
    tenantId?: string;
    conversationType?: string;
  };
  channelData?: {
    tenant?: { id?: string };
    channel?: { id?: string };
    team?: { id?: string };
  };
  from?: {
    id?: string;
    name?: string;
    aadObjectId?: string;
  };
  attachments?: Array<{
    contentType?: string;
    name?: string;
    contentUrl?: string;
  }>;
}

export interface OutgoingTeamsMessage {
  conversationId: string;
  serviceUrl: string;
  text?: string;
  card?: AdaptiveCardPayload;
}

export interface ProactiveSender {
  send(message: OutgoingTeamsMessage): Promise<{ activityId: string | null } | undefined>;
  updateActivity?(params: {
    conversationId: string;
    serviceUrl: string;
    activityId: string;
    card: AdaptiveCardPayload;
  }): Promise<void>;
  getActivityText?(params: { conversationId: string; serviceUrl: string; activityId: string }): Promise<string | null>;
  fetchAttachmentContent?(params: { serviceUrl: string; contentUrl: string }): Promise<Buffer | null>;
  sendStreamChunk?(params: TeamsStreamChunkParams): Promise<{ streamId: string | null }>;
}

// Routing types + parser live in message-preamble.ts (re-exported for compatibility).
export { parseAgentRouting, type RoutingResult } from "./message-preamble.js";

export interface TeamsBotHandlerOptions {
  store: Hermes365Store;
  allowlist: AllowlistPolicy;
  hermesClient: HermesGatewayClient;
  getProfiles: () => AgentProfile[];
  defaultChiefOfStaffSlug: string;
  proactiveSender: ProactiveSender;
  publicBaseUrl: string;
  approvalTtlSeconds: number;
  onEvent?: (event: { type: string; payload: Record<string, unknown> }) => void;
  onCreateKanbanTask?: (params: { boardSlug: string; title: string; body?: string }) => Promise<void>;
  onPauseResume?: (action: "pause" | "resume") => Promise<void>;
  onRestartGateway?: () => Promise<void>;
  getSystemStatus?: () => Promise<{
    uptimeMs?: number;
    tunnelProvider?: string;
    tunnelConnected?: boolean;
    activeRuns?: number;
    alerts?: string[];
  }>;
  /**
   * Shared approval-forwarding path (outbox + dead-letter) injected by the
   * host; the inline submit remains as standalone fallback when absent.
   */
  forwardApprovalDecision?: (
    updated: { id: string; profileSlug: string; runId: string; projectId?: string | null },
    decision: "approved" | "denied",
    reason?: string,
  ) => Promise<boolean>;
  /** Shared Teams receipt-card updater injected by the host; inline fallback when absent. */
  updateApprovalCard?: (updated: { id: string }) => Promise<void>;
  maxConcurrentRuns?: number;
  attachmentQuarantineDir?: string;
  /** Store-backed role lookup; allowlisted actors default to owner (single-owner deployment). */
  resolveRole?: (oid: string) => "owner" | "collaborator" | "viewer";
  /** Suspended-stream poll cadence (defaults: 5s × 120 = 10 min bound). */
  pollIntervalMs?: number;
  pollMaxAttempts?: number;
  /** Suspended-delivery intent TTL (default 7 days); expired intents are dropped. */
  suspendedIntentTtlMs?: number;
  /** Failed-send give-up threshold for suspended intents (default 10). */
  suspendedMaxDeliveryAttempts?: number;
  /**
   * Tenant stamped on system audit events (suspended-intent expiry/give-up).
   * Intent rows carry no tenant; when unset those audits are skipped rather
   * than fabricated. Production wiring passes the configured allowed tenant.
   */
  tenantId?: string;
}

const BOT_ROLE_RANK: Record<string, number> = { viewer: 1, collaborator: 2, owner: 3 };

export interface BotActivityResponse {
  status: number;
  body: Record<string, unknown>;
}

export type { SuspendedDeliveryOutcome };

export class TeamsBotHandler {
  constructor(private readonly options: TeamsBotHandlerOptions) {}

  private roleOf(oid: string): "owner" | "collaborator" | "viewer" {
    return this.options.resolveRole?.(oid) ?? "owner";
  }

  private hasRole(oid: string, minRole: "owner" | "collaborator"): boolean {
    return (BOT_ROLE_RANK[this.roleOf(oid)] ?? 0) >= (BOT_ROLE_RANK[minRole] ?? 0);
  }

  private proposalDeps(): ProposalHandlingDeps {
    return {
      store: this.options.store,
      proactiveSender: this.options.proactiveSender,
      isOwner: (oid) => this.roleOf(oid) === "owner",
      defaultChiefOfStaffSlug: this.options.defaultChiefOfStaffSlug,
      onEvent: this.options.onEvent,
    };
  }

  private suspendedDeps(): SuspendedDeliveryDeps {
    return {
      store: this.options.store,
      hermesClient: this.options.hermesClient,
      proactiveSender: this.options.proactiveSender,
      getProfiles: this.options.getProfiles,
      publicBaseUrl: this.options.publicBaseUrl,
      tenantId: this.options.tenantId,
      suspendedIntentTtlMs: this.options.suspendedIntentTtlMs,
      suspendedMaxDeliveryAttempts: this.options.suspendedMaxDeliveryAttempts,
      onEvent: this.options.onEvent,
    };
  }

  private dispatchDeps(): DispatchDeliveryDeps {
    return {
      store: this.options.store,
      hermesClient: this.options.hermesClient,
      proactiveSender: this.options.proactiveSender,
      publicBaseUrl: this.options.publicBaseUrl,
      approvalTtlSeconds: this.options.approvalTtlSeconds,
      maxConcurrentRuns: this.options.maxConcurrentRuns,
      pollIntervalMs: this.options.pollIntervalMs,
      pollMaxAttempts: this.options.pollMaxAttempts,
      onEvent: this.options.onEvent,
    };
  }

  private slashDeps(): SlashCommandsDeps {
    return {
      store: this.options.store,
      hermesClient: this.options.hermesClient,
      proactiveSender: this.options.proactiveSender,
      isOwner: (oid) => this.roleOf(oid) === "owner",
      hasCollaboratorRole: (oid) => this.hasRole(oid, "collaborator"),
      onPauseResume: this.options.onPauseResume,
      getSystemStatus: this.options.getSystemStatus,
      publicBaseUrl: this.options.publicBaseUrl,
      onEvent: this.options.onEvent,
      issueProjectProposalCard: (params) => this.issueProjectProposalCard(params),
    };
  }

  private messageExtensionDeps(): MessageExtensionDeps {
    return {
      store: this.options.store,
      hasCollaboratorRole: (oid) => this.hasRole(oid, "collaborator"),
      onCreateKanbanTask: this.options.onCreateKanbanTask,
    };
  }

  private approvalActionDeps(): ApprovalActionDeps {
    return {
      store: this.options.store,
      hermesClient: this.options.hermesClient,
      proactiveSender: this.options.proactiveSender,
      isOwner: (oid) => this.roleOf(oid) === "owner",
      forwardApprovalDecision: this.options.forwardApprovalDecision,
      updateApprovalCard: this.options.updateApprovalCard,
      onEvent: this.options.onEvent,
    };
  }

  private cardActionsDeps(): CardActionsDeps {
    return {
      store: this.options.store,
      hermesClient: this.options.hermesClient,
      proactiveSender: this.options.proactiveSender,
      hasCollaboratorRole: (oid) => this.hasRole(oid, "collaborator"),
      isOwner: (oid) => this.roleOf(oid) === "owner",
      onPauseResume: this.options.onPauseResume,
      onRestartGateway: this.options.onRestartGateway,
      onEvent: this.options.onEvent,
    };
  }

  private searchAndUnfurlDeps(): SearchAndUnfurlDeps {
    return {
      store: this.options.store,
      getProfiles: this.options.getProfiles,
      publicBaseUrl: this.options.publicBaseUrl,
      isOwner: (oid) => this.roleOf(oid) === "owner",
      onEvent: this.options.onEvent,
    };
  }

  private messageIngressDeps(): MessageIngressDeps {
    return {
      store: this.options.store,
      proactiveSender: this.options.proactiveSender,
      getProfiles: this.options.getProfiles,
      defaultChiefOfStaffSlug: this.options.defaultChiefOfStaffSlug,
      maxConcurrentRuns: this.options.maxConcurrentRuns,
      attachmentQuarantineDir: this.options.attachmentQuarantineDir,
      hasCollaboratorRole: (oid) => this.hasRole(oid, "collaborator"),
      slashDeps: this.slashDeps(),
    };
  }

  /**
   * Issues a project-proposal card: mints a single-use nonce, persists only
   * its SHA-256 hash (default 24h TTL), and sends the Adaptive Card whose
   * Approve/Decline actions carry the plaintext nonce. Approval verifies
   * and consumes the nonce in handleActivity; re-issuing the same proposal
   * id replaces the stored hash (previously sent cards become invalid).
   */
  async issueProjectProposalCard(params: {
    proposalId: string;
    name: string;
    objectives: string;
    recommendedAgents: string[];
    conversationId: string;
    serviceUrl: string;
    ttlSeconds?: number;
  }): Promise<{ proposalId: string; slug: string; activityId: string | null }> {
    return issueProjectProposalCard(this.proposalDeps(), params);
  }

  async handleActivity(activity: TeamsActivity): Promise<BotActivityResponse> {
    const correlationId = randomUUID();
    const tenantId = activity.channelData?.tenant?.id ?? activity.conversation?.tenantId ?? undefined;
    const actorOid = activity.from?.aadObjectId ?? undefined;

    if (activity.serviceUrl && !isAllowedBotServiceUrl(activity.serviceUrl)) {
      this.options.store.appendAuditEvent({
        correlationId,
        actorOid: actorOid ?? "unknown",
        tenantId: tenantId ?? "unknown",
        action: "teams.activity",
        target: activity.serviceUrl,
        outcome: "denied",
        metadata: { reason: "disallowed_service_url" },
      });
      throw new AuthorizationError("Rejected untrusted Bot Framework serviceUrl.");
    }

    // System activities (conversationUpdate, typing, trace, reactions)
    // carry no user identity and are ignored with 200 below the ingress
    // type check. Asserting the USER allowlist first would 403 + write a
    // denied audit row for every delivery (multiplied by BF retries)
    // instead of the intended ignore. Only shapes the user can act on proceed.
    const actionable =
      activity.type === "message" || activity.type === "invoke" || typeof activity.value?.action === "string";
    if (!actionable) {
      return { status: 200, body: { status: "ignored_activity_type", type: activity.type } };
    }

    // Fail-closed tenant & owner allowlist check
    try {
      this.options.allowlist.assertAuthorized(tenantId, actorOid);
    } catch (err) {
      this.options.store.appendAuditEvent({
        correlationId,
        actorOid: actorOid ?? "unknown",
        tenantId: tenantId ?? "unknown",
        action: "teams.activity",
        target: activity.conversation?.id ?? "unknown",
        outcome: "denied",
        metadata: { reason: err instanceof Error ? err.message : "unauthorized" },
      });
      throw err;
    }
    // assertAuthorized above throws unless both are present; narrow for TS.
    if (!actorOid || !tenantId) {
      throw new AuthorizationError("Missing tenant or actor identity.");
    }

    // Real Bot Framework activities always carry an id; without one we can
    // neither dedupe replays nor build a stable Hermes idempotency key.
    if (!activity.id) {
      return { status: 400, body: { error: "Missing activity.id" } };
    }

    // Activity replay protection
    if (!this.options.store.claimActivityId(activity.id)) {
      return { status: 200, body: { status: "duplicate_ignored", activityId: activity.id } };
    }

    try {
      // Handle Adaptive Card approval submission
      if (activity.value?.action === "h365_approval") {
        return await this.handleApprovalAction(activity, actorOid, tenantId, correlationId);
      }

      // Clarification replies are handled by card-actions.ts.
      if (activity.value?.action === "h365_clarify") {
        return await handleClarifyAction(this.cardActionsDeps(), {
          value: activity.value,
          conversationId: activity.conversation?.id,
          serviceUrl: activity.serviceUrl,
          actorOid,
          tenantId,
          correlationId,
        });
      }

      // Project-proposal decisions (builder emits h365_project_proposal;
      // h365_proposal kept as a legacy alias) are handled by the extracted
      // proposal-handling collaborator: approval provisions the project.
      if (activity.value?.action === "h365_project_proposal" || activity.value?.action === "h365_proposal") {
        return await handleProposalDecision(this.proposalDeps(), {
          value: activity.value,
          actorOid,
          tenantId,
          correlationId,
          teamsChannelId: activity.channelData?.channel?.id ?? null,
          teamsTeamId: activity.channelData?.team?.id ?? null,
        });
      }

      // PR-review decisions are recorded by card-actions.ts.
      if (activity.value?.action === "h365_pr_review") {
        return await handlePrReviewAction(this.cardActionsDeps(), {
          value: activity.value,
          actorOid,
          tenantId,
          correlationId,
        });
      }

      // Owner-only operations card actions (/status, /ops).
      if (activity.value?.action === "h365_ops") {
        return await handleSystemOpsAction(this.cardActionsDeps(), {
          value: activity.value,
          conversationId: activity.conversation?.id,
          serviceUrl: activity.serviceUrl,
          actorOid,
          tenantId,
          correlationId,
        });
      }

      // Teams native AI feedback loop (thumbs up / thumbs down)
      if (
        activity.type === "invoke" &&
        activity.name === "message/submitAction" &&
        activity.value?.actionName === "feedback"
      ) {
        return handleFeedbackInvoke(this.searchAndUnfurlDeps(), {
          activity,
          actorOid,
          tenantId,
          correlationId,
        });
      }

      // Adaptive Card Universal Actions (`Action.Execute` + card `refresh`)
      if (activity.type === "invoke" && activity.name === "adaptiveCard/action") {
        const actionObj = (activity.value?.action as Record<string, unknown> | undefined) ?? {};
        const verb = typeof actionObj.verb === "string" ? actionObj.verb : "";
        const actionData = (actionObj.data as Record<string, unknown> | undefined) ?? {};
        if (verb === "h365_ops") {
          const opsRes = await handleSystemOpsAction(this.cardActionsDeps(), {
            value: actionData,
            conversationId: activity.conversation?.id,
            serviceUrl: activity.serviceUrl,
            actorOid,
            tenantId,
            correlationId,
          });
          if (opsRes.status === 200) {
            return {
              status: 200,
              body: {
                statusCode: 200,
                type: "application/vnd.microsoft.activity.message",
                value: String(opsRes.body.message ?? "Operation completed."),
              },
            };
          }
          return {
            status: 200,
            body: {
              statusCode: opsRes.status,
              type: "application/vnd.microsoft.error",
              value: { code: "ActionFailed", message: String(opsRes.body.error ?? "System operation failed") },
            },
          };
        }
        if (verb === "h365_approval_refresh") {
          return handleApprovalCardRefresh(this.searchAndUnfurlDeps(), {
            approvalId: String(actionData.approvalId ?? ""),
            actorOid,
          });
        }
        if (verb === "h365_approval") {
          const decisionRes = await this.handleApprovalAction(
            { ...activity, value: actionData },
            actorOid,
            tenantId,
            correlationId,
          );
          if (decisionRes.status === 200) {
            return handleApprovalCardRefresh(this.searchAndUnfurlDeps(), {
              approvalId: String(actionData.approvalId ?? ""),
              actorOid,
            });
          }
          return {
            status: 200,
            body: {
              statusCode: decisionRes.status,
              type: "application/vnd.microsoft.error",
              value: { code: "ActionFailed", message: String(decisionRes.body.error ?? "Approval failed") },
            },
          };
        }
      }

      // Teams Search Message Extension (`composeExtension/query`)
      if (activity.type === "invoke" && activity.name === "composeExtension/query") {
        return handleSearchMessageExtension(this.searchAndUnfurlDeps(), activity.value);
      }

      // Teams Link Unfurling (`composeExtension/queryLink`)
      if (activity.type === "invoke" && activity.name === "composeExtension/queryLink") {
        return handleLinkUnfurling(this.searchAndUnfurlDeps(), activity.value);
      }

      // Teams Message Extension fetchTask + invoke actions live in
      // message-extension-handling.ts (Task Module form + convert actions).
      if (activity.type === "invoke" && activity.name === "composeExtension/fetchTask") {
        return await handleMessageExtensionFetchTask(activity.value);
      }
      if (activity.type === "invoke" && activity.value?.commandId) {
        return await handleMessageExtensionAction(this.messageExtensionDeps(), {
          value: activity.value,
          activityId: activity.id,
          text: activity.text,
          channelId: activity.channelData?.channel?.id ?? null,
          actorOid,
          tenantId,
          correlationId,
        });
      }

      // Message ingress (routing, slash commands, gates, mapping, prompt
      // framing) lives in message-ingress.ts; dispatch + ack stay here.
      const ingress = await prepareMessageDispatch(this.messageIngressDeps(), {
        activity,
        actorOid,
        tenantId,
        correlationId,
      });
      if (ingress.kind === "respond") return ingress.response;

      // Acknowledge Teams immediately; dispatch run asynchronously
      void this.dispatchAndDeliverAsync({
        profile: ingress.profile,
        prompt: ingress.framedPrompt,
        sessionKey: ingress.sessionKey,
        idempotencyKey: activity.id ?? correlationId,
        projectId: ingress.projectId,
        conversationId: ingress.conversationId,
        serviceUrl: ingress.serviceUrl,
        correlationId,
      });

      return {
        status: 202,
        body: {
          status: "accepted",
          profileSlug: ingress.profileSlug,
          correlationId,
        },
      };
    } catch (err) {
      // Pre-ack failure: release the dedupe claim so the Bot Framework
      // retry reprocesses this activity instead of receiving
      // duplicate_ignored (200) and losing it permanently.
      this.options.store.releaseActivityClaim(activity.id);
      throw err;
    }
  }

  // Approval-card decision handling lives in approval-action.ts; this
  // wrapper keeps the handler internal call surface unchanged.
  private async handleApprovalAction(
    activity: TeamsActivity,
    actorOid: string,
    tenantId: string,
    correlationId: string,
  ): Promise<BotActivityResponse> {
    return handleApprovalAction(this.approvalActionDeps(), {
      value: activity.value,
      actorOid,
      tenantId,
      correlationId,
    });
  }

  /**
   * Delivers the terminal outcome for a run with a persisted suspended-
   * delivery intent, if Hermes now reports it terminal. Intended for the
   * periodic reconciler: one getRun per call, no-op (intent kept) while the
   * run is non-terminal or getRun transiently fails; clears intent and
   * tracking only after a successful proactive delivery. A failed send
   * keeps the intent ("failed") so a later tick can retry.
   * Implementation lives in suspended-delivery.ts.
   */
  async deliverSuspendedOutcomeIfTerminal(runId: string): Promise<SuspendedDeliveryOutcome> {
    return deliverSuspendedOutcomeIfTerminal(this.suspendedDeps(), runId);
  }

  // Run dispatch + stream delivery lives in dispatch-delivery.ts; this
  // wrapper keeps the handler internal call surface unchanged.
  private async dispatchAndDeliverAsync(params: {
    profile: Pick<AgentProfile, "slug" | "displayName" | "sectionName" | "model">;
    prompt: string;
    sessionKey: string;
    idempotencyKey: string;
    projectId: string | null;
    conversationId: string;
    serviceUrl: string;
    correlationId: string;
  }): Promise<void> {
    return dispatchAndDeliverAsync(this.dispatchDeps(), params);
  }
}
