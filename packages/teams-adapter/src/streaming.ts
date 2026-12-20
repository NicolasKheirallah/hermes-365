import { sanitizeForTeams } from "@hermes365/auth";
import type { AdaptiveCardPayload } from "./cards.js";

export interface TeamsStreamCitation {
  position: number;
  title: string;
  url: string;
  snippet?: string;
}

export interface TeamsStreamChunkParams {
  conversationId: string;
  serviceUrl: string;
  streamId?: string | null;
  streamType: "informative" | "streaming" | "final";
  streamSequence: number;
  text: string;
  replyToId?: string;
  aiGenerated?: boolean;
  citations?: TeamsStreamCitation[];
  feedbackLoopEnabled?: boolean;
  streamResult?: "success" | "timeout" | "error";
  card?: AdaptiveCardPayload;
}

export interface StreamChunkSender {
  sendStreamChunk?(params: TeamsStreamChunkParams): Promise<{ streamId: string | null }>;
}

/**
 * Extracts inline markdown links `[title](https://...)` from final agent output
 * into Teams Schema.org citation descriptors (deduplicated, capped at 10).
 */
export function extractInlineCitations(text: string): TeamsStreamCitation[] {
  const citations: TeamsStreamCitation[] = [];
  const seen = new Set<string>();
  const linkRe = /\[([^\]]{1,120})\]\((https:\/\/[^)\s]{4,500})\)/g;
  for (const match of text.matchAll(linkRe)) {
    const title = match[1]?.trim();
    const url = match[2]?.trim();
    if (!title || !url || seen.has(url)) continue;
    seen.add(url);
    citations.push({
      position: citations.length + 1,
      title,
      url,
    });
    if (citations.length >= 10) break;
  }
  return citations;
}

/**
 * Manages one progressive Teams Bot streaming lifecycle:
 * informative updates -> throttled streaming text deltas -> final sealed message
 * with AI-generated label, grounded citations, and thumbs feedback loop.
 */
export class TeamsStreamSession {
  private streamId: string | null = null;
  private sequence = 0;
  private lastFlushMs = 0;
  private finalized = false;
  private readonly minFlushIntervalMs: number;

  constructor(
    private readonly sender: StreamChunkSender,
    private readonly target: { conversationId: string; serviceUrl: string; replyToId?: string },
    options: { minFlushIntervalMs?: number } = {},
  ) {
    this.minFlushIntervalMs = options.minFlushIntervalMs ?? 750;
  }

  get isSupported(): boolean {
    return typeof this.sender.sendStreamChunk === "function";
  }

  get activeStreamId(): string | null {
    return this.streamId;
  }

  async sendInformative(statusText: string): Promise<void> {
    if (!this.isSupported || this.finalized) return;
    this.sequence += 1;
    try {
      const res = await this.sender.sendStreamChunk?.({
        conversationId: this.target.conversationId,
        serviceUrl: this.target.serviceUrl,
        replyToId: this.target.replyToId,
        streamId: this.streamId,
        streamType: "informative",
        streamSequence: this.sequence,
        text: sanitizeForTeams(statusText).slice(0, 300),
      });
      if (!this.streamId && res?.streamId) {
        this.streamId = res.streamId;
      }
      this.lastFlushMs = Date.now();
    } catch {
      // Best-effort progressive UX: never fail the run on a transient typing chunk.
    }
  }

  async sendDelta(accumulatedText: string): Promise<void> {
    if (!this.isSupported || this.finalized) return;
    const now = Date.now();
    if (this.sequence > 0 && now - this.lastFlushMs < this.minFlushIntervalMs) {
      return;
    }
    const clean = sanitizeForTeams(accumulatedText);
    if (!clean.trim()) return;
    this.sequence += 1;
    try {
      const res = await this.sender.sendStreamChunk?.({
        conversationId: this.target.conversationId,
        serviceUrl: this.target.serviceUrl,
        replyToId: this.target.replyToId,
        streamId: this.streamId,
        streamType: "streaming",
        streamSequence: this.sequence,
        text: clean,
      });
      if (!this.streamId && res?.streamId) {
        this.streamId = res.streamId;
      }
      this.lastFlushMs = now;
    } catch {
      // Swallow transient chunk error; final delivery will still succeed.
    }
  }

  async finalize(params: {
    text: string;
    card?: AdaptiveCardPayload;
    aiGenerated?: boolean;
    feedbackLoopEnabled?: boolean;
    streamResult?: "success" | "timeout" | "error";
    citations?: TeamsStreamCitation[];
  }): Promise<boolean> {
    if (!this.isSupported || this.finalized) return false;
    this.finalized = true;
    const cleanText = sanitizeForTeams(params.text) || "(No output returned)";
    const citations = params.citations ?? extractInlineCitations(cleanText);
    this.sequence += 1;
    try {
      await this.sender.sendStreamChunk?.({
        conversationId: this.target.conversationId,
        serviceUrl: this.target.serviceUrl,
        replyToId: this.target.replyToId,
        streamId: this.streamId,
        streamType: "final",
        streamSequence: this.sequence,
        text: cleanText,
        aiGenerated: params.aiGenerated ?? true,
        feedbackLoopEnabled: params.feedbackLoopEnabled ?? true,
        streamResult: params.streamResult ?? "success",
        citations,
        card: params.card,
      });
      return true;
    } catch {
      return false;
    }
  }
}
