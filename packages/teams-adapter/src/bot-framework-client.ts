import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { AuthenticationError, isAllowedBotServiceUrl } from "@hermes365/auth";
import type { OutgoingTeamsMessage, ProactiveSender } from "./bot-handler.js";
import type { TeamsStreamChunkParams } from "./streaming.js";

const BOT_FRAMEWORK_JWKS_URL = "https://login.botframework.com/v1/.well-known/keys";
const BOT_FRAMEWORK_ISSUER = "https://api.botframework.com";

function normaliseServiceUrl(value: string): string {
  try {
    return new URL(value).href.replace(/\/+$/, "");
  } catch {
    return value.trim().replace(/\/+$/, "");
  }
}

/**
 * Binds a verified Bot Framework JWT to the activity serviceUrl when the
 * token carries a serviceUrl claim (audit SEC-8): claim present + mismatch
 * (or missing body serviceUrl) rejects. Claim absent: accepted for now —
 * whether every connector token shape carries the claim is unverified
 * against a live tenant, so failing closed could break all bot delivery;
 * absent-claim tokens remain constrained by JWT signature/audience and the
 * host-suffix allowlist at send sites. Revisit once live token shapes are
 * sampled.
 */
export function assertBotServiceUrlClaimMatches(claim: string | null, activityServiceUrl: string): void {
  if (!claim) return;
  if (!activityServiceUrl || normaliseServiceUrl(activityServiceUrl) !== normaliseServiceUrl(claim)) {
    throw new AuthenticationError("Bot Framework JWT serviceUrl claim does not match activity serviceUrl.");
  }
}

export interface BotFrameworkJwtVerifierOptions {
  botAppId: string;
  jwksResolver?: JWTVerifyGetKey;
}

/**
 * Verifies inbound Microsoft Bot Framework JWTs on POST /api/messages against
 * Microsoft's Bot Framework OpenID/JWKS signing keys.
 */
export class BotFrameworkJwtVerifier {
  private readonly jwks: JWTVerifyGetKey;
  private readonly botAppId: string;

  constructor(options: BotFrameworkJwtVerifierOptions) {
    if (!options.botAppId.trim()) {
      throw new Error("BotFrameworkJwtVerifier requires non-empty botAppId.");
    }
    this.botAppId = options.botAppId.trim();
    this.jwks = options.jwksResolver ?? createRemoteJWKSet(new URL(BOT_FRAMEWORK_JWKS_URL));
  }

  async verifyAuthorizationHeader(authHeader: string | undefined): Promise<{ serviceUrlClaim: string | null }> {
    if (!authHeader) {
      throw new AuthenticationError("Missing Bot Framework Authorization header.");
    }
    const [scheme, token] = authHeader.split(" ");
    if (scheme?.toLowerCase() !== "bearer" || !token) {
      throw new AuthenticationError("Bot Framework Authorization header must use Bearer scheme.");
    }
    try {
      const { payload } = await jwtVerify(token.trim(), this.jwks, {
        issuer: BOT_FRAMEWORK_ISSUER,
        audience: this.botAppId,
        algorithms: ["RS256"],
      });
      const claim = payload.serviceUrl;
      return { serviceUrlClaim: typeof claim === "string" && claim.trim() ? claim.trim() : null };
    } catch {
      // Generic client-facing message: jose error detail must not leak.
      throw new AuthenticationError("Invalid Bot Framework JWT.");
    }
  }
}

export interface BotFrameworkProactiveSenderOptions {
  botAppId: string;
  botAppPassword: string;
  botTenantId: string;
  fetchImpl?: typeof fetch;
}

/**
 * Acquires single-tenant Bot Framework OAuth2 client_credentials tokens and delivers
 * proactive messages / Adaptive Cards to Teams conversations.
 */
export class BotFrameworkProactiveSender implements ProactiveSender {
  private readonly fetchImpl: typeof fetch;
  private cachedToken: { token: string; expiresAtMs: number } | null = null;

  constructor(private readonly options: BotFrameworkProactiveSenderOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async getAccessToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.cachedToken.expiresAtMs - 60_000) {
      return this.cachedToken.token;
    }

    const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(this.options.botTenantId)}/oauth2/v2.0/token`;
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: this.options.botAppId,
      client_secret: this.options.botAppPassword,
      scope: "https://api.botframework.com/.default",
    });

    const res = await this.fetchImpl(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Bot OAuth token acquisition failed (${res.status}): ${errText}`);
    }

    const data = (await res.json()) as { access_token: string; expires_in?: number };
    const ttlSec = Number(data.expires_in ?? 3599);
    this.cachedToken = {
      token: data.access_token,
      expiresAtMs: Date.now() + ttlSec * 1000,
    };
    return data.access_token;
  }

  async send(message: OutgoingTeamsMessage): Promise<{ activityId: string | null }> {
    if (!isAllowedBotServiceUrl(message.serviceUrl)) {
      throw new Error(`Refusing proactive delivery to untrusted serviceUrl: ${message.serviceUrl}`);
    }

    const token = await this.getAccessToken();
    const base = message.serviceUrl.replace(/\/+$/, "");
    const url = `${base}/v3/conversations/${encodeURIComponent(message.conversationId)}/activities`;

    const activity: Record<string, unknown> = {
      type: "message",
      text: message.text ?? "",
    };

    if (message.card) {
      activity.attachments = [
        {
          contentType: "application/vnd.microsoft.card.adaptive",
          content: message.card,
        },
      ];
    }

    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(activity),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Teams proactive send failed (${res.status}): ${errText}`);
    }
    const body = (await res.json().catch(() => ({}))) as { id?: string };
    return { activityId: typeof body.id === "string" ? body.id : null };
  }

  /**
   * Sends a Teams Bot Framework progressive streaming chunk (`informative`, `streaming`, or `final`),
   * attaching AI-generated labels, grounded citations, and native feedback loop flags on `final`.
   */
  async sendStreamChunk(params: TeamsStreamChunkParams): Promise<{ streamId: string | null }> {
    if (!isAllowedBotServiceUrl(params.serviceUrl)) {
      throw new Error(`Refusing stream delivery to untrusted serviceUrl: ${params.serviceUrl}`);
    }
    const token = await this.getAccessToken();
    const base = params.serviceUrl.replace(/\/+$/, "");
    const url = `${base}/v3/conversations/${encodeURIComponent(params.conversationId)}/activities`;

    const isFinal = params.streamType === "final";
    const entities: Array<Record<string, unknown>> = [
      {
        type: "streaminfo",
        ...(params.streamId ? { streamId: params.streamId } : {}),
        streamType: params.streamType,
        streamSequence: params.streamSequence,
        ...(isFinal && params.streamResult ? { streamResult: params.streamResult } : {}),
      },
    ];

    if (isFinal && (params.aiGenerated || (params.citations && params.citations.length > 0))) {
      const msgEntity: Record<string, unknown> = {
        type: "https://schema.org/Message",
        "@type": "Message",
        "@context": "https://schema.org",
      };
      if (params.aiGenerated) {
        msgEntity.additionalType = ["AIGeneratedContent"];
      }
      if (params.citations && params.citations.length > 0) {
        msgEntity.citation = params.citations.map((c) => ({
          "@type": "Claim",
          position: c.position,
          appearance: {
            "@type": "DigitalDocument",
            name: c.title,
            url: c.url,
            ...(c.snippet ? { abstract: c.snippet } : {}),
          },
        }));
      }
      entities.push(msgEntity);
    }

    const activity: Record<string, unknown> = {
      type: isFinal ? "message" : "typing",
      text: params.text,
      ...(isFinal ? { textFormat: "markdown" } : {}),
      ...(params.replyToId ? { replyToId: params.replyToId } : {}),
      entities,
      ...(isFinal && params.feedbackLoopEnabled ? { channelData: { feedbackLoopEnabled: true } } : {}),
    };

    if (isFinal && params.card) {
      activity.attachments = [
        {
          contentType: "application/vnd.microsoft.card.adaptive",
          content: params.card,
        },
      ];
    }

    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(activity),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Teams stream chunk (${params.streamType}) failed (${res.status}): ${errText}`);
    }
    const body = (await res.json().catch(() => ({}))) as { id?: string };
    return { streamId: typeof body.id === "string" ? body.id : (params.streamId ?? null) };
  }

  async updateActivity(params: {
    conversationId: string;
    serviceUrl: string;
    activityId: string;
    card: OutgoingTeamsMessage["card"];
  }): Promise<void> {
    if (!isAllowedBotServiceUrl(params.serviceUrl)) {
      throw new Error(`Refusing activity update to untrusted serviceUrl: ${params.serviceUrl}`);
    }
    const token = await this.getAccessToken();
    const base = params.serviceUrl.replace(/\/+$/, "");
    const url = `${base}/v3/conversations/${encodeURIComponent(params.conversationId)}/activities/${encodeURIComponent(params.activityId)}`;

    const res = await this.fetchImpl(url, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        type: "message",
        attachments: params.card
          ? [{ contentType: "application/vnd.microsoft.card.adaptive", content: params.card }]
          : [],
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Teams activity update failed (${res.status}): ${errText}`);
    }
  }

  /** Fetches one prior activity's text in a conversation (thread context), or null. */
  async getActivityText(params: {
    conversationId: string;
    serviceUrl: string;
    activityId: string;
  }): Promise<string | null> {
    if (!isAllowedBotServiceUrl(params.serviceUrl)) return null;
    try {
      const token = await this.getAccessToken();
      const base = params.serviceUrl.replace(/\/+$/, "");
      const url = `${base}/v3/conversations/${encodeURIComponent(params.conversationId)}/activities/${encodeURIComponent(params.activityId)}`;
      const res = await this.fetchImpl(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return null;
      const body = (await res.json().catch(() => null)) as { text?: unknown } | null;
      return typeof body?.text === "string" && body.text.trim() ? body.text : null;
    } catch {
      return null;
    }
  }

  /**
   * Downloads an attachment content URL with the Bot token.
   * Defense in depth: HTTPS only, strict Microsoft host allowlist on the
   * initial URL and every redirect hop (manual redirects), Bot token only
   * ever sent to allowlisted hosts, streamed body with a hard 25 MB cap.
   */
  async fetchAttachmentContent(params: { serviceUrl: string; contentUrl: string }): Promise<Buffer | null> {
    if (!isAllowedBotServiceUrl(params.serviceUrl)) return null;
    const MAX_BYTES = 25 * 1024 * 1024;
    const ALLOWED_SUFFIXES = [
      ".botframework.com",
      ".trafficmanager.net",
      ".microsoft.com",
      ".sharepoint.com",
      ".sharepointonline.com",
      ".office.com",
      ".office365.com",
    ];
    const isAllowedHost = (raw: string): URL | null => {
      try {
        const u = new URL(raw);
        if (u.protocol !== "https:") return null;
        const host = u.hostname.toLowerCase();
        if (!ALLOWED_SUFFIXES.some((s) => host.endsWith(s) && host.length > s.length)) return null;
        return u;
      } catch {
        return null;
      }
    };
    let current = isAllowedHost(params.contentUrl);
    if (!current) return null;
    try {
      const token = await this.getAccessToken();
      for (let hop = 0; hop <= 3; hop++) {
        const res = await this.fetchImpl(current.toString(), {
          headers: { Authorization: `Bearer ${token}` },
          redirect: "manual",
          signal: AbortSignal.timeout(15_000),
        });
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get("location");
          if (!location || hop === 3) return null;
          const next = isAllowedHost(new URL(location, current).toString());
          if (!next) return null;
          current = next;
          continue;
        }
        if (!res.ok) return null;
        const declared = Number(res.headers.get("content-length") ?? 0);
        if (declared > MAX_BYTES) return null;
        if (!res.body) {
          const buf = Buffer.from(await res.arrayBuffer());
          return buf.byteLength <= MAX_BYTES ? buf : null;
        }
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > MAX_BYTES) {
            await reader.cancel().catch(() => undefined);
            return null;
          }
          chunks.push(value);
        }
        return Buffer.concat(chunks, total);
      }
      return null;
    } catch {
      return null;
    }
  }
}
