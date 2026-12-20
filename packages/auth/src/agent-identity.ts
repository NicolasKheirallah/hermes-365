import { existsSync, readFileSync } from "node:fs";

export interface EntraAgentIdentityConfig {
  tenantId: string;
  blueprintId: string;
  agentIdentityId: string;
  /** Prefer Federated Identity Credential assertion file over static client secrets. */
  ficAssertionPath?: string;
  clientSecret?: string;
  fetchImpl?: typeof fetch;
}

export interface AgentIdentityStatus {
  configured: boolean;
  mode: "fic" | "client_secret" | "unconfigured";
  blueprintId: string | null;
  agentIdentityId: string | null;
  provenance: "measured";
}

export interface AgentTokenClaimsSummary {
  sub: string | null;
  oid: string | null;
  act: Record<string, unknown> | null;
  idtyp: string | null;
  azp: string | null;
}

/**
 * Microsoft Entra Agent ID client for autonomous background agent tasks
 * (Blueprint + Agent Identity + FIC / client_credentials / fmi_path) and
 * interactive multi-agent OAuth 2.0 On-Behalf-Of (OBO) exchanges.
 */
export class EntraAgentIdentityClient {
  private readonly fetchImpl: typeof fetch;
  private readonly tokenCache = new Map<string, { token: string; expiresAtMs: number }>();

  constructor(private readonly config: EntraAgentIdentityConfig) {
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  getStatus(): AgentIdentityStatus {
    const hasIds = Boolean(
      this.config.tenantId.trim() && this.config.blueprintId.trim() && this.config.agentIdentityId.trim(),
    );
    const hasFic = Boolean(this.config.ficAssertionPath?.trim() && existsSync(this.config.ficAssertionPath.trim()));
    const hasSecret = Boolean(this.config.clientSecret?.trim());
    const mode: AgentIdentityStatus["mode"] = !hasIds
      ? "unconfigured"
      : hasFic
        ? "fic"
        : hasSecret
          ? "client_secret"
          : "unconfigured";

    return {
      configured: mode !== "unconfigured",
      mode,
      blueprintId: this.config.blueprintId.trim() || null,
      agentIdentityId: this.config.agentIdentityId.trim() || null,
      provenance: "measured",
    };
  }

  private buildClientAuthParams(): Record<string, string> {
    const status = this.getStatus();
    if (!status.configured) {
      throw new Error(
        "Microsoft Entra Agent ID is not configured (set ENTRA_AGENT_BLUEPRINT_ID, ENTRA_AGENT_IDENTITY_ID, and ENTRA_AGENT_FIC_ASSERTION_PATH or ENTRA_AGENT_CLIENT_SECRET).",
      );
    }
    if (status.mode === "fic") {
      const ficPath = this.config.ficAssertionPath?.trim() ?? "";
      const assertion = readFileSync(ficPath, "utf8").trim();
      if (!assertion) throw new Error("Entra Agent ID FIC assertion file is empty.");
      return {
        client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
        client_assertion: assertion,
      };
    }
    return {
      client_secret: (this.config.clientSecret ?? "").trim(),
    };
  }

  /**
   * Acquires an autonomous app-only access token scoped to `scope` (default Graph `.default`),
   * passing `fmi_path` so Entra issues a token with `sub` = agent identity.
   */
  async acquireAutonomousToken(scope = "https://graph.microsoft.com/.default"): Promise<string> {
    const cacheKey = `auto:${scope}`;
    const cached = this.tokenCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAtMs - 60_000) {
      return cached.token;
    }

    const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(this.config.tenantId)}/oauth2/v2.0/token`;
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: this.config.blueprintId,
      fmi_path: this.config.agentIdentityId,
      scope,
      ...this.buildClientAuthParams(),
    });

    const res = await this.fetchImpl(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Entra Agent ID autonomous token acquisition failed (${res.status}): ${errText.slice(0, 300)}`);
    }

    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) {
      throw new Error("Entra Agent ID token response missing access_token.");
    }
    const ttlMs = Math.max(60, Number(data.expires_in ?? 3599)) * 1000;
    this.tokenCache.set(cacheKey, { token: data.access_token, expiresAtMs: Date.now() + ttlMs });
    return data.access_token;
  }

  /**
   * Interactive OAuth 2.0 On-Behalf-Of (OBO) exchange: preserves the signed-in user as `sub`
   * while stamping the agent identity in the `act` claim for least-privilege auditability.
   */
  async acquireOnBehalfOfToken(userAssertionJwt: string, scope: string): Promise<string> {
    if (!userAssertionJwt.trim()) {
      throw new Error("OBO exchange requires a non-empty user assertion JWT.");
    }
    const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(this.config.tenantId)}/oauth2/v2.0/token`;
    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      client_id: this.config.blueprintId,
      fmi_path: this.config.agentIdentityId,
      assertion: userAssertionJwt.trim(),
      scope,
      requested_token_use: "on_behalf_of",
      ...this.buildClientAuthParams(),
    });

    const res = await this.fetchImpl(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Entra Agent ID OBO token exchange failed (${res.status}): ${errText.slice(0, 300)}`);
    }
    const data = (await res.json()) as { access_token?: string };
    if (!data.access_token) {
      throw new Error("Entra Agent ID OBO response missing access_token.");
    }
    return data.access_token;
  }
}

/**
 * Decodes non-secret identity claims (`sub`, `oid`, `act`, `idtyp`, `azp`) from a verified JWT
 * for structured audit logging (never logs raw token strings).
 */
export function inspectAgentIdentityClaims(jwt: string): AgentTokenClaimsSummary {
  try {
    const parts = jwt.split(".");
    if (parts.length !== 3 || !parts[1]) {
      return { sub: null, oid: null, act: null, idtyp: null, azp: null };
    }
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
    return {
      sub: typeof payload.sub === "string" ? payload.sub : null,
      oid: typeof payload.oid === "string" ? payload.oid : null,
      act: typeof payload.act === "object" && payload.act !== null ? (payload.act as Record<string, unknown>) : null,
      idtyp: typeof payload.idtyp === "string" ? payload.idtyp : null,
      azp: typeof payload.azp === "string" ? payload.azp : null,
    };
  } catch {
    return { sub: null, oid: null, act: null, idtyp: null, azp: null };
  }
}
