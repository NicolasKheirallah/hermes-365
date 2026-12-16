import type { ApprovalRiskLevel, RunStatus } from "@hermes365/contracts";
import { sanitizeForTeams } from "@hermes365/auth";
import type { HermesGatewayClient } from "@hermes365/hermes-client";
import type { Hermes365Store } from "@hermes365/persistence";

export interface DiscussionTurn {
  round: number;
  profileSlug: string;
  text: string;
  runId: string;
  timestamp: string;
}

/**
 * Surfaced when a discussion participant (or the synthesizer) run pauses on a
 * Hermes approval gate. `approvalId` is "" when the Hermes event carried no
 * approval id (mirrors the gateway client's String(... ?? "") mapping);
 * callers creating a local approval row should treat "" as absent.
 */
export interface DiscussionApprovalRequiredInfo {
  profileSlug: string;
  runId: string;
  approvalId: string;
  actionType: string;
  summary: string;
  resourceTarget: string;
  riskLevel: ApprovalRiskLevel;
  /** Gateway approval.request identity for authority-mode answering. */
  requestId?: string;
  executionGeneration?: number;
  choices?: string[];
  command?: string;
  description?: string;
}

export interface DiscussionResult {
  discussionId: string;
  topic: string;
  participants: string[];
  turns: DiscussionTurn[];
  synthesis: string;
  /** True when a participant run stopped on an approval gate instead of finishing. */
  awaitingApproval?: boolean;
}

const HARD_MAX_TURNS = 12;
const TURN_TIMEOUT_MS = 180_000;

type RunTracker = Pick<
  Hermes365Store,
  "trackActiveRun" | "removeActiveRun" | "tryReserveRunSlot" | "confirmRunSlot" | "releaseRunSlot"
>;

export class DiscussionOrchestrator {
  constructor(
    private readonly hermesClient: HermesGatewayClient,
    private readonly runTracker?: RunTracker,
  ) {}

  /**
   * Executes a bounded multi-agent Discussion Mode session across existing Hermes profiles.
   * Enforces hard turn limits, per-turn timeouts, and loop protection
   * (agent replies never re-enter bot ingress).
   */
  async runDiscussion(params: {
    discussionId: string;
    projectId: string;
    topic: string;
    participants: string[];
    rounds?: number;
    synthesizerSlug?: string;
    onTurn?: (turn: DiscussionTurn) => void;
    /**
     * Fired once per run when a participant (or synthesizer) stream yields
     * approval_required, before the current synthesis-skip behavior applies.
     * Callback errors are swallowed so surfacing cannot abort the discussion.
     */
    onApprovalRequired?: (info: DiscussionApprovalRequiredInfo) => void;
    /**
     * Hard cap forwarded to the run-slot reservation so concurrent
     * discussions cannot collectively exceed the service-wide run limit.
     * Defaults to unbounded only when the caller supplies no tracker cap.
     */
    maxConcurrentRuns?: number;
    signal?: AbortSignal;
  }): Promise<DiscussionResult> {
    if (params.participants.length < 2) {
      throw new Error("Discussion mode requires at least 2 specialist profiles.");
    }

    const rounds = Math.max(1, Math.min(params.rounds ?? 1, 3));
    const maxTurns = Math.min(rounds * params.participants.length, HARD_MAX_TURNS);
    const turns: DiscussionTurn[] = [];
    let stoppedForApproval = false;

    const runAndCollect = async (
      slug: string,
      prompt: string,
      sessionKey: string,
      idempotencyKey: string,
    ): Promise<{
      text: string;
      runId: string;
      outcome: "completed" | "failed" | "approval" | "cancelled" | "timeout";
    }> => {
      const slot = this.runTracker?.tryReserveRunSlot(
        { profileSlug: slug, projectId: params.projectId },
        params.maxConcurrentRuns ?? Number.POSITIVE_INFINITY,
      );
      if (this.runTracker && !slot) {
        // At the service-wide cap: fail this turn without creating a run
        // instead of tracking past the limit.
        return { text: "Maximum concurrent runs limit reached", runId: "", outcome: "failed" };
      }
      let run: RunStatus;
      try {
        run = await this.hermesClient.createRun({
          profileSlug: slug,
          prompt,
          projectId: params.projectId,
          sessionKey,
          idempotencyKey,
        });
      } catch (err) {
        if (slot) this.runTracker?.releaseRunSlot(slot);
        throw err;
      }
      if (slot) {
        this.runTracker?.confirmRunSlot(slot, run.runId);
      } else {
        this.runTracker?.trackActiveRun({ runId: run.runId, profileSlug: slug, projectId: params.projectId });
      }
      let text = "";
      let outcome: "completed" | "failed" | "approval" | "cancelled" | "timeout" = "timeout";
      let approvalNotified = false;
      const turnSignal = params.signal
        ? AbortSignal.any([AbortSignal.timeout(TURN_TIMEOUT_MS), params.signal])
        : AbortSignal.timeout(TURN_TIMEOUT_MS);
      try {
        for await (const evt of this.hermesClient.streamRunEvents(slug, run.runId, turnSignal)) {
          if (evt.type === "delta") text += evt.text;
          else if (evt.type === "completed") {
            text = evt.outputText || text;
            outcome = "completed";
          } else if (evt.type === "failed") {
            text = sanitizeForTeams(evt.error) || "Run failed";
            outcome = "failed";
          } else if (evt.type === "approval_required") {
            outcome = "approval";
            if (!approvalNotified) {
              approvalNotified = true;
              try {
                params.onApprovalRequired?.({
                  profileSlug: slug,
                  runId: run.runId,
                  approvalId: evt.approvalId ? String(evt.approvalId) : "",
                  actionType: String(evt.actionType ?? "tool_execution"),
                  summary: String(evt.summary ?? "Approval required"),
                  resourceTarget: String(evt.resourceTarget ?? "local"),
                  riskLevel: evt.riskLevel,
                  requestId: evt.requestId,
                  executionGeneration: evt.executionGeneration,
                  choices: evt.choices,
                  command: evt.command,
                  description: evt.description,
                });
              } catch (err) {
                // Surfacing must never abort the discussion; the run stays
                // tracked and synthesis-skip behavior below still applies.
                // But never silently: a failed surface wedges the Hermes run
                // paused with no decidable approval anywhere.
                console.warn(
                  JSON.stringify({
                    level: "warn",
                    event: "discussion.approval_surface_failed",
                    runId: run.runId,
                    profileSlug: slug,
                    approvalId: evt.approvalId ? String(evt.approvalId) : "",
                    error: err instanceof Error ? err.message : String(err),
                  }),
                );
              }
            }
          } else if (evt.type === "cancelled") {
            outcome = "cancelled";
          }
        }
      } catch (err) {
        const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
        outcome = timedOut ? "timeout" : "failed";
        if (!timedOut) {
          text = sanitizeForTeams(err instanceof Error ? err.message : String(err)) || "Run failed";
        }
      } finally {
        // Only terminal outcomes release the slot; timeout/approval runs may
        // still be active in Hermes and stay tracked for reconcile to clean up.
        if (outcome === "completed" || outcome === "failed" || outcome === "cancelled") {
          this.runTracker?.removeActiveRun(run.runId);
        }
      }
      return { text, runId: run.runId, outcome };
    };

    outer: for (let round = 1; round <= rounds; round++) {
      for (const slug of params.participants) {
        if (turns.length >= maxTurns) break;
        if (params.signal?.aborted) break outer;

        const priorContext =
          turns.length === 0
            ? "You are opening the discussion."
            : turns.map((t) => `[${t.profileSlug} (Round ${t.round})]: ${t.text}`).join("\n\n");

        const prompt = [
          `Multi-Agent Project Discussion (Project: ${params.projectId}, Round ${round}/${rounds})`,
          `Topic: ${params.topic}`,
          `Provide an independent, concise specialist perspective. Challenge weak assumptions and identify concrete risks.`,
          priorContext,
        ].join("\n\n");

        const result = await runAndCollect(
          slug,
          prompt,
          `h365:discussion:${params.discussionId}:${slug}`,
          `${params.discussionId}:r${round}:${slug}`,
        );

        let turnText: string;
        if (result.outcome === "completed") {
          turnText = sanitizeForTeams(result.text) || "(No contribution returned)";
        } else if (result.outcome === "failed") {
          turnText = `[Run failed: ${sanitizeForTeams(result.text) || "unknown error"}]`;
        } else if (result.outcome === "timeout") {
          turnText = "(Timed out waiting for this participant; the run may still be active in Hermes)";
        } else if (result.outcome === "cancelled") {
          turnText = "(Run cancelled)";
        } else {
          turnText = "(Awaiting approval: this turn paused before completing)";
        }

        const turn: DiscussionTurn = {
          round,
          profileSlug: slug,
          text: turnText,
          runId: result.runId,
          timestamp: new Date().toISOString(),
        };
        turns.push(turn);
        try {
          params.onTurn?.(turn);
        } catch (err) {
          // Incremental persistence is best-effort per turn: log and continue
          // the discussion instead of losing the remaining turns.
          console.warn(
            JSON.stringify({
              level: "warn",
              event: "discussion.turn_persist_failed",
              runId: turn.runId,
              profileSlug: slug,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        }

        if (result.outcome === "approval") {
          stoppedForApproval = true;
          break outer;
        }
        if (result.outcome === "cancelled") break outer;
      }
    }

    if (params.signal?.aborted) {
      return {
        discussionId: params.discussionId,
        topic: params.topic,
        participants: params.participants,
        turns,
        synthesis: "(Discussion cancelled by the requesting client; completed turns were saved.)",
      };
    }

    if (stoppedForApproval) {
      return {
        discussionId: params.discussionId,
        topic: params.topic,
        participants: params.participants,
        turns,
        synthesis: "(Synthesis skipped: a participant run is awaiting approval in Hermes)",
        awaitingApproval: true,
      };
    }

    const synthesizer = params.synthesizerSlug ?? params.participants[0] ?? "";
    const synthPrompt = [
      `Synthesize the following multi-agent discussion on "${params.topic}" into a crisp executive recommendation, key risks, and open decisions for the user:`,
      ...turns.map((t) => `[${t.profileSlug}]: ${t.text}`),
    ].join("\n\n");

    const synth = await runAndCollect(
      synthesizer,
      synthPrompt,
      `h365:discussion:${params.discussionId}:synthesis`,
      `${params.discussionId}:synthesis`,
    );

    return {
      discussionId: params.discussionId,
      topic: params.topic,
      participants: params.participants,
      turns,
      synthesis:
        synth.outcome === "completed"
          ? sanitizeForTeams(synth.text) || "(No synthesis returned)"
          : `(Synthesis did not complete: ${synth.outcome})`,
      ...(synth.outcome === "approval" ? { awaitingApproval: true } : {}),
    };
  }
}
