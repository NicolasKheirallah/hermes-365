import { sanitizeForTeams } from "@hermes365/auth";
import type { HermesGatewayClient } from "@hermes365/hermes-client";

export interface DiscussionTurn {
  round: number;
  profileSlug: string;
  text: string;
  runId: string;
  timestamp: string;
}

export interface DiscussionResult {
  discussionId: string;
  topic: string;
  participants: string[];
  turns: DiscussionTurn[];
  synthesis: string;
}

const HARD_MAX_TURNS = 12;

export class DiscussionOrchestrator {
  constructor(private readonly hermesClient: HermesGatewayClient) {}

  /**
   * Executes a bounded multi-agent Discussion Mode session across existing Hermes profiles.
   * Enforces hard turn limits and loop protection (agent replies never re-enter bot ingress).
   */
  async runDiscussion(params: {
    discussionId: string;
    projectId: string;
    topic: string;
    participants: string[];
    rounds?: number;
    synthesizerSlug?: string;
  }): Promise<DiscussionResult> {
    if (params.participants.length < 2) {
      throw new Error("Discussion mode requires at least 2 specialist profiles.");
    }

    const rounds = Math.max(1, Math.min(params.rounds ?? 1, 3));
    const maxTurns = Math.min(rounds * params.participants.length, HARD_MAX_TURNS);
    const turns: DiscussionTurn[] = [];

    for (let round = 1; round <= rounds; round++) {
      for (const slug of params.participants) {
        if (turns.length >= maxTurns) break;

        const priorContext =
          turns.length === 0
            ? "You are opening the discussion."
            : turns
                .map((t) => `[${t.profileSlug} (Round ${t.round})]: ${t.text}`)
                .join("\n\n");

        const prompt = [
          `Multi-Agent Project Discussion (Project: ${params.projectId}, Round ${round}/${rounds})`,
          `Topic: ${params.topic}`,
          `Provide an independent, concise specialist perspective. Challenge weak assumptions and identify concrete risks.`,
          priorContext,
        ].join("\n\n");

        const run = await this.hermesClient.createRun({
          profileSlug: slug,
          prompt,
          projectId: params.projectId,
          sessionKey: `h365:discussion:${params.discussionId}:${slug}`,
          idempotencyKey: `${params.discussionId}:r${round}:${slug}`,
        });

        let text = "";
        for await (const evt of this.hermesClient.streamRunEvents(slug, run.runId)) {
          if (evt.type === "delta") text += evt.text;
          else if (evt.type === "completed") text = evt.outputText || text;
        }

        turns.push({
          round,
          profileSlug: slug,
          text: sanitizeForTeams(text) || "(No contribution returned)",
          runId: run.runId,
          timestamp: new Date().toISOString(),
        });
      }
    }

    const synthesizer = params.synthesizerSlug ?? params.participants[0]!;
    const synthPrompt = [
      `Synthesize the following multi-agent discussion on "${params.topic}" into a crisp executive recommendation, key risks, and open decisions for the user:`,
      ...turns.map((t) => `[${t.profileSlug}]: ${t.text}`),
    ].join("\n\n");

    const synthRun = await this.hermesClient.createRun({
      profileSlug: synthesizer,
      prompt: synthPrompt,
      projectId: params.projectId,
      sessionKey: `h365:discussion:${params.discussionId}:synthesis`,
      idempotencyKey: `${params.discussionId}:synthesis`,
    });

    let synthText = "";
    for await (const evt of this.hermesClient.streamRunEvents(synthesizer, synthRun.runId)) {
      if (evt.type === "delta") synthText += evt.text;
      else if (evt.type === "completed") synthText = evt.outputText || synthText;
    }

    return {
      discussionId: params.discussionId,
      topic: params.topic,
      participants: params.participants,
      turns,
      synthesis: sanitizeForTeams(synthText) || "(No synthesis returned)",
    };
  }
}
