import { computeApprovalPayloadHash, generateApprovalNonce, sanitizeForTeams } from "@hermes365/auth";
import type { AgentProfile } from "@hermes365/contracts";
import { type HermesGatewayClient, HermesOfflineError } from "@hermes365/hermes-client";
import type { Hermes365Store } from "@hermes365/persistence";
import type { ProactiveSender } from "./bot-handler.js";
import { buildAgentQuestionCard, buildAgentResponseCard, buildApprovalCard, buildOfflineCard } from "./cards.js";
import { TeamsStreamSession } from "./streaming.js";
import { withPartialNote } from "./suspended-delivery.js";

/**
 * Run dispatch + stream delivery extracted from TeamsBotHandler: reserves a
 * run slot, creates the Hermes run, streams events to Teams (approvals,
 * clarifications, terminal cards), and, when the stream suspends on a human
 * decision, polls to a terminal state or persists a suspended-delivery
 * intent for the reconciler. Pure collaborator; the handler delegates here.
 */
export interface DispatchDeliveryDeps {
  store: Hermes365Store;
  hermesClient: HermesGatewayClient;
  proactiveSender: ProactiveSender;
  publicBaseUrl: string;
  approvalTtlSeconds: number;
  maxConcurrentRuns?: number;
  pollIntervalMs?: number;
  pollMaxAttempts?: number;
  onEvent?: (event: { type: string; payload: Record<string, unknown> }) => void;
}

export interface DispatchAndDeliverParams {
  profile: Pick<AgentProfile, "slug" | "displayName" | "sectionName" | "model">;
  prompt: string;
  sessionKey: string;
  idempotencyKey: string;
  projectId: string | null;
  conversationId: string;
  serviceUrl: string;
  correlationId: string;
}

export async function dispatchAndDeliverAsync(
  deps: DispatchDeliveryDeps,
  params: DispatchAndDeliverParams,
): Promise<void> {
  let slot: string | null = null;
  let createdRunId: string | null = null;
  let awaitingDecision = false;
  let pollForTerminal: (() => Promise<boolean>) | null = null;
  let pollRan = false;
  try {
    if (deps.maxConcurrentRuns !== undefined) {
      slot = deps.store.tryReserveRunSlot(
        { profileSlug: params.profile.slug, projectId: params.projectId },
        deps.maxConcurrentRuns,
      );
      if (!slot) {
        await deps.proactiveSender.send({
          conversationId: params.conversationId,
          serviceUrl: params.serviceUrl,
          text: "All agent slots are busy right now (concurrency limit reached). Please retry in a moment.",
        });
        return;
      }
    }
    const run = await deps.hermesClient.createRun({
      profileSlug: params.profile.slug,
      prompt: params.prompt,
      projectId: params.projectId ?? undefined,
      sessionKey: params.sessionKey,
      idempotencyKey: params.idempotencyKey,
      correlationId: params.correlationId,
    });
    createdRunId = run.runId;
    if (slot) {
      deps.store.confirmRunSlot(slot, run.runId);
      slot = null;
    } else {
      deps.store.trackActiveRun({
        runId: run.runId,
        profileSlug: params.profile.slug,
        projectId: params.projectId,
      });
    }

    let accumulated = "";
    let deliveredTerminal = false;
    const streamSession = new TeamsStreamSession(deps.proactiveSender, {
      conversationId: params.conversationId,
      serviceUrl: params.serviceUrl,
    });
    if (streamSession.isSupported) {
      await streamSession.sendInformative(`${params.profile.displayName} is working on your request...`);
    }
    pollForTerminal = async () => {
      if (pollRan) return deliveredTerminal;
      pollRan = true;
      const intervalMs = deps.pollIntervalMs ?? 5_000;
      const maxAttempts = deps.pollMaxAttempts ?? 120;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        await new Promise((r) => setTimeout(r, intervalMs));
        try {
          const status = await deps.hermesClient.getRun(params.profile.slug, run.runId);
          if (status.status === "completed") {
            deliveredTerminal = true;
            await deps.proactiveSender.send({
              conversationId: params.conversationId,
              serviceUrl: params.serviceUrl,
              card: buildAgentResponseCard({
                agent: params.profile,
                text: status.outputText || withPartialNote(accumulated),
                runId: run.runId,
                deepLinkUrl: `${deps.publicBaseUrl}/app/runs/${run.runId}?profile=${encodeURIComponent(params.profile.slug)}`,
              }),
            });
            deps.store.clearSuspendedDeliveryIntent(run.runId);
            return true;
          }
          if (status.status === "unknown") {
            // Canonical-authority gateway lost this turn's outcome in a
            // restart and paused the session until the run is acknowledged.
            // Resolve it, then deliver the interrupted outcome instead of
            // polling a wedged run until the bound expires.
            if (status.admissionId === undefined || status.executionGeneration === undefined) {
              continue;
            }
            try {
              await deps.hermesClient.resolveUnknownRun(
                params.profile.slug,
                run.runId,
                status.admissionId,
                status.executionGeneration,
              );
            } catch {
              continue; // retry resolution on the next poll; bounded by maxAttempts
            }
            deliveredTerminal = true;
            await deps.proactiveSender.send({
              conversationId: params.conversationId,
              serviceUrl: params.serviceUrl,
              text: sanitizeForTeams(
                `Run ${run.runId} cancelled: gateway restarted mid-run and the outcome was unknown; resolved as interrupted.${accumulated ? ` Partial output: ${accumulated}` : ""}`,
              ),
            });
            deps.store.clearSuspendedDeliveryIntent(run.runId);
            return true;
          }
          if (status.status === "failed" || status.status === "cancelled") {
            deliveredTerminal = true;
            await deps.proactiveSender.send({
              conversationId: params.conversationId,
              serviceUrl: params.serviceUrl,
              text: sanitizeForTeams(`Run ${run.runId} ${status.status}: ${status.error ?? accumulated}`),
            });
            deps.store.clearSuspendedDeliveryIntent(run.runId);
            return true;
          }
        } catch {
          // Transient poll failure: keep polling within the bound.
        }
      }
      // Unresolved past the poll bound: persist a delivery intent so the
      // outcome can still be delivered to Teams when the run terminates
      // (via deliverSuspendedOutcomeIfTerminal from the reconciler).
      deps.store.recordSuspendedDeliveryIntent({
        runId: run.runId,
        conversationId: params.conversationId,
        serviceUrl: params.serviceUrl,
        // Sanitised at record time: both delivery paths sanitise again, and
        // stored text should never carry raw control/markup payloads.
        accumulatedText: sanitizeForTeams(accumulated),
      });
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "teams.dispatch_unresolved_after_approval",
          runId: run.runId,
        }),
      );
      return false;
    };

    for await (const evt of deps.hermesClient.streamRunEvents(
      params.profile.slug,
      run.runId,
      AbortSignal.timeout(30 * 60 * 1000),
    )) {
      if (evt.type === "delta") {
        accumulated += evt.text;
        if (streamSession.isSupported) {
          await streamSession.sendDelta(accumulated);
        }
      } else if (evt.type === "tool_call" && streamSession.isSupported) {
        const toolName =
          typeof (evt as Record<string, unknown>).toolName === "string"
            ? String((evt as Record<string, unknown>).toolName)
            : "tool";
        await streamSession.sendInformative(`${params.profile.displayName} is running ${toolName}...`);
      } else if (evt.type === "approval_required") {
        awaitingDecision = true;
        const nonce = generateApprovalNonce();
        const payloadHash = computeApprovalPayloadHash({
          runId: run.runId,
          profileSlug: params.profile.slug,
          actionType: evt.actionType,
          resourceTarget: evt.resourceTarget,
          summary: evt.summary,
        });
        const approval = deps.store.createApprovalRequest({
          id: evt.approvalId || undefined,
          runId: run.runId,
          profileSlug: params.profile.slug,
          projectId: params.projectId,
          actionType: evt.actionType,
          summary: evt.summary,
          resourceTarget: evt.resourceTarget,
          riskLevel: evt.riskLevel,
          payloadHash,
          nonce,
          requestedBy: params.profile.slug,
          ttlSeconds: deps.approvalTtlSeconds,
          gatewayRequestId: evt.requestId ?? (evt.approvalId || null),
          gatewayChoices: evt.choices ?? [],
          executionGeneration: evt.executionGeneration ?? null,
          command: evt.command ?? null,
          description: evt.description ?? null,
        });
        const sent = await deps.proactiveSender.send({
          conversationId: params.conversationId,
          serviceUrl: params.serviceUrl,
          card: buildApprovalCard({
            approval,
            deepLinkUrl: `${deps.publicBaseUrl}/app/approvals/${approval.id}`,
            useUniversalActions: true,
          }),
        });
        if (sent?.activityId) {
          deps.store.attachTeamsCardToApproval({
            approvalId: approval.id,
            activityId: sent.activityId,
            conversationId: params.conversationId,
            serviceUrl: params.serviceUrl,
          });
        }
        deps.onEvent?.({
          type: "approval.created",
          payload: { approvalId: approval.id, profileSlug: params.profile.slug },
        });
      } else if (evt.type === "clarify_required") {
        awaitingDecision = true;
        await deps.proactiveSender.send({
          conversationId: params.conversationId,
          serviceUrl: params.serviceUrl,
          card: buildAgentQuestionCard({
            runId: run.runId,
            profileSlug: params.profile.slug,
            question: evt.question,
            requestId: evt.requestId,
            executionGeneration: evt.executionGeneration,
          }),
        });
      } else if (evt.type === "cancelled") {
        deliveredTerminal = true;
        await deps.proactiveSender.send({
          conversationId: params.conversationId,
          serviceUrl: params.serviceUrl,
          text: `Run ${run.runId} was cancelled.`,
        });
      } else if (evt.type === "completed") {
        deliveredTerminal = true;
        const finalText = evt.outputText || accumulated;
        const responseCard = buildAgentResponseCard({
          agent: params.profile,
          text: finalText,
          runId: run.runId,
          deepLinkUrl: `${deps.publicBaseUrl}/app/runs/${run.runId}?profile=${encodeURIComponent(params.profile.slug)}`,
        });
        const streamed = streamSession.isSupported
          ? await streamSession.finalize({
              text: finalText,
              card: responseCard,
              aiGenerated: true,
              feedbackLoopEnabled: true,
              streamResult: "success",
            })
          : false;
        if (!streamed) {
          await deps.proactiveSender.send({
            conversationId: params.conversationId,
            serviceUrl: params.serviceUrl,
            card: responseCard,
          });
        }
      } else if (evt.type === "failed") {
        deliveredTerminal = true;
        await deps.proactiveSender.send({
          conversationId: params.conversationId,
          serviceUrl: params.serviceUrl,
          text: sanitizeForTeams(`Run ${run.runId} failed: ${evt.error}`),
        });
      }
    }

    if (!deliveredTerminal && pollForTerminal && (awaitingDecision || !accumulated.trim())) {
      // Stream closed (or suspended) while Hermes waits on a human decision:
      // poll to a terminal state and deliver the outcome when it lands.
      // Unresolved runs keep their tracking row for the periodic reconciler.
      const done = await pollForTerminal();
      if (!done) return;
    }

    deps.store.removeActiveRun(run.runId);
    if (!deliveredTerminal && accumulated.trim()) {
      await deps.proactiveSender.send({
        conversationId: params.conversationId,
        serviceUrl: params.serviceUrl,
        card: buildAgentResponseCard({
          agent: params.profile,
          text: withPartialNote(accumulated),
          runId: run.runId,
          deepLinkUrl: `${deps.publicBaseUrl}/app/runs/${run.runId}?profile=${encodeURIComponent(params.profile.slug)}`,
        }),
      });
    }
  } catch (err) {
    if (awaitingDecision && pollForTerminal && createdRunId) {
      // Stream timed out/errored while a decision was outstanding: route into
      // the same bounded poll instead of dropping the outcome.
      if (slot) deps.store.releaseRunSlot(slot);
      const done = await pollForTerminal().catch(() => false);
      if (done) deps.store.removeActiveRun(createdRunId);
      return;
    }
    if (slot) deps.store.releaseRunSlot(slot);
    if (createdRunId) deps.store.removeActiveRun(createdRunId);
    const reason =
      err instanceof HermesOfflineError
        ? err.message
        : `Failed to dispatch to ${params.profile.displayName}: ${err instanceof Error ? err.message : String(err)}`;
    try {
      await deps.proactiveSender.send({
        conversationId: params.conversationId,
        serviceUrl: params.serviceUrl,
        card: buildOfflineCard(sanitizeForTeams(reason)),
      });
    } catch (sendErr) {
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "teams.dispatch_error_delivery_failed",
          error: sendErr instanceof Error ? sendErr.message : String(sendErr),
        }),
      );
    }
  }
}
