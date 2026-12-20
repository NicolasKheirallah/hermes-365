import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { HealthDetailed, AgentProfile } from "@hermes365/contracts";
import {
  type AllowlistPolicy,
  AuthenticationError,
  AuthorizationError,
  type EntraJwtVerifier,
  type VerifiedPrincipal,
} from "@hermes365/auth";
import {
  DiscussionOrchestrator,
  HermesCliBridge,
  ProjectService,
  type KanbanWatcherState,
} from "@hermes365/project-management";
import {
  GraphTokenUnavailableError,
  GraphApiError,
  WorkIQTokenUnavailableError,
  WorkIQApiError,
} from "@hermes365/microsoft-graph";
import {
  discoverHermesProfiles,
  HermesApiError,
  type HermesGatewayClient,
  HermesOfflineError,
} from "@hermes365/hermes-client";
import type { Hermes365Store } from "@hermes365/persistence";
import type { ProactiveSender } from "@hermes365/teams-adapter";
import type { IntegrationConfig } from "../config.js";
import { ActivityFire } from "../activity-fire.js";
import { createApprovalForwarding } from "./approval-forwarding.js";
import { createAuthGuards } from "./auth-guards.js";
import { createHealthReport, type DbIntegrityStatus } from "./health.js";
import { logEvent } from "../logger.js";
import type { TunnelProvider } from "../tunnel.js";

export interface AuthenticatedRequest extends Request {
  principal?: VerifiedPrincipal;
  correlationId?: string;
}

/** Claims of a cryptographically verified delegated Graph token. */
export interface GraphTokenClaims {
  oid?: unknown;
  exp?: unknown;
  aud?: unknown;
  scp?: unknown;
  [claim: string]: unknown;
}

export interface IntegrationAppDeps {
  config: IntegrationConfig;
  store: Hermes365Store;
  hermesClient: HermesGatewayClient;
  jwtVerifier: EntraJwtVerifier;
  allowlist: AllowlistPolicy;
  tunnelProvider: TunnelProvider;
  proactiveSender: ProactiveSender;
  discoverProfiles?: () => AgentProfile[];
  cliBridge?: HermesCliBridge;
  getUnhandledRejectionCount?: () => number;
  localDiagToken?: string;
  webDistDir?: string;
  enableApprovalForwardRetry?: boolean;
  /** Optional Kanban watcher health source for /system/metrics (wired in index.ts). */
  getKanbanWatcherState?: () => KanbanWatcherState | null;
  /** Optional graceful-exit callback for owner-initiated remote restart (wired in index.ts). */
  requestRestart?: () => void;
  verifyBotRequest?: (req: Request) => Promise<void>;
  /**
   * Cryptographic verifier for delegated Graph tokens (signature + issuer +
   * expiry via the tenant JWKS). Injectable for tests; production always
   * uses the Entra remote JWKS default. Throws on any verification failure.
   */
  verifyGraphToken?: (token: string) => Promise<GraphTokenClaims>;
}

export interface ApiAuthContext {
  oidOf: (req: AuthenticatedRequest) => string;
  tenantOf: (req: AuthenticatedRequest) => string;
  requireEntraAuth: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>;
  requireRole: (
    minRole: VerifiedPrincipal["role"],
  ) => (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  requireOwner: (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  requireCollaborator: (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  rateLimitExceeded: (map: Map<string, { count: number; resetAt: number }>, key: string, limit: number) => boolean;
}

export interface ApiEventContext {
  sseClients: Set<Response>;
  sseByOid: Map<string, Set<Response>>;
  broadcastEvent: (event: { type: string; payload: Record<string, unknown> }) => void;
}

export interface ApiApprovalContext {
  updateApprovalCard: (updated: { id: string }) => Promise<void>;
  forwardApprovalDecision: (
    updated: { id: string; profileSlug: string; runId: string; projectId?: string | null },
    decision: "approved" | "denied",
    reason?: string,
  ) => Promise<boolean>;
}

export interface ApiProfileContext {
  getProfiles: () => AgentProfile[];
  getChiefOfStaffSlug: () => string;
  cliBridge: HermesCliBridge;
  projectService: ProjectService;
  discussionOrchestrator: DiscussionOrchestrator;
}

export interface ApiHealthContext {
  buildDetailedHealth: (principal?: { oid: string; role: VerifiedPrincipal["role"] }) => Promise<HealthDetailed>;
  dbIntegrity: DbIntegrityStatus;
  refreshDbIntegrityIfStale: () => void;
}

export interface ApiContext {
  deps: IntegrationAppDeps;
  auditMutation: (req: AuthenticatedRequest, action: string, target: string, projectId?: string | null) => void;
  getGraphToken: (
    req: AuthenticatedRequest,
    res: Response,
    requiredScopes?: readonly string[],
  ) => Promise<string | null>;
  getWorkIQToken: (
    req: AuthenticatedRequest,
    res: Response,
    requiredScopes?: readonly string[],
  ) => Promise<string | null>;
  auth: ApiAuthContext;
  events: ApiEventContext;
  approvals: ApiApprovalContext;
  profiles: ApiProfileContext;
  health: ApiHealthContext;
}

// Token-usage types + reader live in health.ts (re-exported for compatibility).
export { readPersistedTokenUsage, type PersistedTokenUsage } from "./health.js";

/** How long default profile discovery (full filesystem scan) is cached. */
const PROFILE_CACHE_TTL_MS = 10_000;

/** Memoizes a synchronous producer for `ttlMs`; producer failures are never cached. */
export function withTtlCache<T>(produce: () => T, ttlMs: number): () => T {
  let cached: { at: number; value: T } | null = null;
  return () => {
    const now = Date.now();
    if (cached && now - cached.at < ttlMs) return cached.value;
    const value = produce();
    cached = { at: now, value };
    return value;
  };
}

/** Keyed variant of withTtlCache (bounded, FIFO-evicting; producer throws stay uncached). */
export function withKeyedTtlCache<K, T>(produce: (key: K) => T, ttlMs: number, maxEntries = 64): (key: K) => T {
  const cache = new Map<K, { at: number; value: T }>();
  return (key: K) => {
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && now - hit.at < ttlMs) return hit.value;
    const value = produce(key);
    if (cache.size >= maxEntries) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { at: now, value });
    return value;
  };
}

export function createApiContext(deps: IntegrationAppDeps): ApiContext {
  // Server-side Teams activity ping on approval.created (app-permission Graph
  // token; no-op until bot credentials are configured). De-duped per approval.
  const activityFire = new ActivityFire({
    botAppId: deps.config.botAppId,
    botAppPassword: deps.config.botAppPassword,
    botTenantId: deps.config.botTenantId,
    // Per-fire union: env allowlist ∪ store principals holding owner role, so
    // owners provisioned via the Principals UI ping without a restart.
    recipientOids: () => [
      ...deps.config.allowedUserOids,
      ...deps.store
        .listPrincipals()
        .filter((p) => p.role === "owner")
        .map((p) => p.entraOid),
    ],
    publicBaseUrl: deps.config.publicBaseUrl,
    log: logEvent,
  });
  // Real-time SSE Event Bus broadcasting cross-surface updates to all open Teams Tabs
  const sseClients = new Set<Response>();
  const sseByOid = new Map<string, Set<Response>>();
  // Approval events carry ids/profile slugs for the deciding owner; viewers
  // and collaborators must not receive them on the shared bus (the approvals
  // list already strips nonces for non-owners). Other event types stay
  // workspace-global as before.
  const isOwnerOid = (oid: string): boolean => {
    const role = deps.store.getPrincipal(oid)?.role;
    if (role) return role === "owner";
    return deps.config.allowedUserOids.some((o) => o.toLowerCase() === oid.toLowerCase());
  };
  const broadcastEvent = (event: { type: string; payload: Record<string, unknown> }) => {
    const line = `event: ${event.type}\ndata: ${JSON.stringify({ ...event, timestamp: new Date().toISOString() })}\n\n`;
    const recipients: Set<Response> = event.type.startsWith("approval.")
      ? new Set([...sseByOid.entries()].filter(([oid]) => isOwnerOid(oid)).flatMap(([, set]) => [...set]))
      : sseClients;
    const evict = (client: Response): void => {
      sseClients.delete(client);
      for (const [oid, set] of sseByOid) {
        if (set.delete(client) && set.size === 0) sseByOid.delete(oid);
      }
    };
    for (const client of recipients) {
      try {
        // Backpressure guard: a wedged client (suspended tab, half-open
        // socket) must not accumulate unbounded buffered writes. End it so
        // the client reconnects and resyncs from a fresh snapshot.
        if (client.writableLength > 1_000_000) {
          client.end();
          evict(client);
          continue;
        }
        client.write(line);
      } catch {
        evict(client);
      }
    }
    if (event.type === "approval.created") {
      void activityFire.fireApprovalCreated(event.payload.approvalId, event.payload.profileSlug);
    } else if (event.type === "run.completed" && typeof event.payload.runId === "string") {
      void activityFire.fireTypedActivity({
        dedupeId: event.payload.runId,
        activityType: "runCompleted",
        topicValue: `Run completed (${String(event.payload.profileSlug ?? "agent")})`,
        previewText: `Run ${event.payload.runId} completed in Hermes 365.`,
        webPath: `/app/runs/${encodeURIComponent(event.payload.runId)}`,
        templateParameters: [
          { name: "agent", value: String(event.payload.profileSlug ?? "agent") },
          { name: "runId", value: event.payload.runId },
        ],
        deferIfBusy: true,
      });
    } else if (event.type === "run.failed" && typeof event.payload.runId === "string") {
      void activityFire.fireTypedActivity({
        dedupeId: event.payload.runId,
        activityType: "runFailed",
        topicValue: `Run failed (${String(event.payload.profileSlug ?? "agent")})`,
        previewText: `Run ${event.payload.runId} failed in Hermes 365.`,
        webPath: `/app/runs/${encodeURIComponent(event.payload.runId)}`,
        templateParameters: [
          { name: "agent", value: String(event.payload.profileSlug ?? "agent") },
          { name: "runId", value: event.payload.runId },
        ],
        deferIfBusy: true,
      });
    } else if (event.type === "decision.recorded" && typeof event.payload.decisionId === "string") {
      void activityFire.fireTypedActivity({
        dedupeId: event.payload.decisionId,
        activityType: "discussionDecision",
        topicValue: `Project decision recorded`,
        previewText: `A new decision was recorded in Hermes 365.`,
        templateParameters: [{ name: "project", value: String(event.payload.projectId ?? "workspace") }],
        deferIfBusy: true,
      });
    }
  };

  const { oidOf, tenantOf, rateLimitExceeded, requireEntraAuth, requireRole, requireOwner, requireCollaborator } =
    createAuthGuards({
      jwtVerifier: deps.jwtVerifier,
      store: deps.store,
      onAuthError: handleError,
    });

  const auditMutation = (
    req: AuthenticatedRequest,
    action: string,
    target: string,
    projectId?: string | null,
  ): void => {
    deps.store.appendAuditEvent({
      correlationId: req.correlationId ?? randomUUID(),
      actorOid: oidOf(req),
      tenantId: tenantOf(req),
      projectId: projectId ?? null,
      action,
      target,
      outcome: "allowed",
    });
  };

  // Approval-decision forwarding (single path for web/bot/diag surfaces,
  // outbox retry timer included) lives in approval-forwarding.ts.
  const { updateApprovalCard, forwardApprovalDecision } = createApprovalForwarding({
    store: deps.store,
    hermesClient: deps.hermesClient,
    proactiveSender: deps.proactiveSender,
    allowedTenantId: deps.config.allowedTenantId,
    log: logEvent,
    enableRetry: deps.enableApprovalForwardRetry,
  });

  // Delegated Graph token verification: RS256 signature + tenant issuer +
  // expiry via the Entra JWKS (default verifier), then claim-level binding
  // to the authenticated principal (oid/audience/scopes). The claim binding
  // runs only on cryptographically verified claims — unverified base64
  // claims would be forgeable by any authenticated principal.
  let graphJwks: ReturnType<typeof createRemoteJWKSet> | undefined;
  const defaultVerifyGraphToken = async (rawToken: string): Promise<GraphTokenClaims> => {
    graphJwks ??= createRemoteJWKSet(
      new URL(`https://login.microsoftonline.com/${deps.config.entraTenantId}/discovery/v2.0/keys`),
    );
    const { payload } = await jwtVerify(rawToken, graphJwks, {
      issuer: `https://login.microsoftonline.com/${deps.config.entraTenantId}/v2.0`,
      algorithms: ["RS256"],
    });
    return payload as GraphTokenClaims;
  };
  const verifyGraphToken = deps.verifyGraphToken ?? defaultVerifyGraphToken;

  const getGraphToken = async (
    req: AuthenticatedRequest,
    res: Response,
    requiredScopes?: readonly string[],
  ): Promise<string | null> => {
    const token = req.headers["x-graph-access-token"];
    if (typeof token !== "string" || !token.trim()) {
      res.status(401).json({ error: "Delegated X-Graph-Access-Token header required" });
      return null;
    }
    // Fail closed: require a signature-verified JWT bound to this principal.
    // Binding failures log only the failing claim category (never token
    // material or claim values beyond the public audience identifier) so a
    // live 403 can be diagnosed from server logs alone.
    let bindingFailure: "malformed" | "signature" | "oid_mismatch" | "audience" | "expired" | "scope" | null = null;
    let tokenAudience: string | undefined;
    try {
      const parts = token.trim().split(".");
      if (parts.length !== 3 || !parts[1] || !req.principal) {
        bindingFailure = "malformed";
      } else {
        let claims: GraphTokenClaims | null = null;
        try {
          claims = await verifyGraphToken(token.trim());
        } catch {
          bindingFailure = "signature";
        }
        if (claims !== null) {
          const { oid, exp, aud, scp } = claims;
          const audiences = Array.isArray(aud) ? aud : [aud];
          tokenAudience = audiences.find((a): a is string => typeof a === "string");
          // Entra issues Graph v2 tokens with either the URL audience or
          // Graph's well-known application GUID (verified live 2026-12-15:
          // aud=00000003-0000-0000-c000-000000000000 was rejected here while
          // every other claim matched). Both forms name only Graph.
          const isGraphAudience = audiences.some(
            (a) =>
              a === "https://graph.microsoft.com" ||
              a === "https://graph.microsoft.com/" ||
              a === "00000003-0000-0000-c000-000000000000",
          );
          if (typeof oid !== "string" || oid.toLowerCase() !== req.principal.oid.toLowerCase()) {
            bindingFailure = "oid_mismatch";
          } else if (!isGraphAudience) {
            bindingFailure = "audience";
          } else if (typeof exp !== "number" || exp * 1000 <= Date.now()) {
            bindingFailure = "expired";
          } else if (requiredScopes && requiredScopes.length > 0) {
            // Defense in depth: the route's required delegated scopes must be
            // present in the token's scp claim (space-separated in v2 tokens).
            // Graph remains the enforcer of record; this stops a token minted
            // for one surface (e.g. Mail.ReadWrite) being replayed at another
            // (e.g. SharePoint publish) from this service.
            const granted = new Set(typeof scp === "string" ? scp.split(/\s+/).filter(Boolean) : []);
            if (!requiredScopes.every((s) => granted.has(s))) bindingFailure = "scope";
          }
        }
      }
    } catch {
      bindingFailure = "malformed";
    }
    if (bindingFailure) {
      logEvent("warn", "graph.token_binding_failed", {
        reason: bindingFailure,
        ...(tokenAudience ? { audience: tokenAudience } : {}),
        correlationId: req.correlationId,
      });
      res.status(403).json({ error: "Graph token does not belong to the authenticated principal" });
      return null;
    }
    return token.trim();
  };

  const getWorkIQToken = async (
    req: AuthenticatedRequest,
    res: Response,
    requiredScopes: readonly string[] = ["WorkIQAgent.Ask"],
  ): Promise<string | null> => {
    const token = req.headers["x-workiq-token"];
    if (typeof token !== "string" || !token.trim()) {
      res.status(401).json({
        error:
          "Work IQ delegated token required (x-workiq-token header with api://workiq.svc.cloud.microsoft/WorkIQAgent.Ask).",
        code: "WORKIQ_TOKEN_UNAVAILABLE",
      });
      return null;
    }
    let bindingFailure: "malformed" | "signature" | "oid_mismatch" | "audience" | "expired" | "scope" | null = null;
    try {
      const parts = token.trim().split(".");
      if (parts.length !== 3 || !parts[1] || !req.principal) {
        bindingFailure = "malformed";
      } else {
        let claims: GraphTokenClaims | null = null;
        try {
          claims = await verifyGraphToken(token.trim());
        } catch {
          bindingFailure = "signature";
        }
        if (claims !== null) {
          const { oid, exp, aud, scp } = claims;
          const audiences = Array.isArray(aud) ? aud : [aud];
          const isWorkIQAudience = audiences.some(
            (a) =>
              a === "api://workiq.svc.cloud.microsoft" ||
              a === "https://workiq.svc.cloud.microsoft" ||
              a === "https://workiq.svc.cloud.microsoft/",
          );
          if (typeof oid !== "string" || oid.toLowerCase() !== req.principal.oid.toLowerCase()) {
            bindingFailure = "oid_mismatch";
          } else if (!isWorkIQAudience) {
            bindingFailure = "audience";
          } else if (typeof exp !== "number" || exp * 1000 <= Date.now()) {
            bindingFailure = "expired";
          } else if (requiredScopes.length > 0) {
            const granted = new Set(typeof scp === "string" ? scp.split(/\s+/).filter(Boolean) : []);
            if (!requiredScopes.every((s) => granted.has(s))) bindingFailure = "scope";
          }
        }
      }
    } catch {
      bindingFailure = "malformed";
    }
    if (bindingFailure) {
      logEvent("warn", "workiq.token_binding_failed", {
        reason: bindingFailure,
        correlationId: req.correlationId,
      });
      res.status(403).json({ error: "Work IQ token does not belong to the authenticated principal" });
      return null;
    }
    return token.trim();
  };

  const cliBridge = deps.cliBridge ?? new HermesCliBridge();

  const getChiefOfStaffSlug = () => deps.store.getSetting("chief_of_staff_slug") ?? deps.config.defaultChiefOfStaffSlug;

  // Default discovery scans every profile dir + YAML on disk, and health
  // builds / routing / dispatch call it per request, so cache it for one TTL
  // window (a newly created profile appears in pickers/routing within it).
  // An injected discoverProfiles keeps caller-owned freshness (tests).
  const getProfiles = deps.discoverProfiles
    ? deps.discoverProfiles
    : withTtlCache(
        () =>
          discoverHermesProfiles({
            hermesHome: deps.config.hermesHome,
            chiefOfStaffSlug: getChiefOfStaffSlug(),
          }),
        PROFILE_CACHE_TTL_MS,
      );
  const projectService = new ProjectService(deps.store, cliBridge);
  const discussionOrchestrator = new DiscussionOrchestrator(deps.hermesClient, deps.store);

  // DB-integrity caching + detailed-health builder live in health.ts.
  const { dbIntegrity, refreshDbIntegrityIfStale, buildDetailedHealth } = createHealthReport({
    store: deps.store,
    hermesClient: deps.hermesClient,
    tunnelProvider: deps.tunnelProvider,
    getProfiles,
    tokenPrices: deps.config.tokenPrices,
  });
  return {
    deps,
    auditMutation,
    getGraphToken,
    getWorkIQToken,
    auth: { oidOf, tenantOf, requireEntraAuth, requireRole, requireOwner, requireCollaborator, rateLimitExceeded },
    events: { sseClients, sseByOid, broadcastEvent },
    approvals: { updateApprovalCard, forwardApprovalDecision },
    profiles: { cliBridge, projectService, discussionOrchestrator, getChiefOfStaffSlug, getProfiles },
    health: { buildDetailedHealth, dbIntegrity, refreshDbIntegrityIfStale },
  };
}

export function handleError(err: unknown, res: Response, correlationId?: string): void {
  const isAuthError = err instanceof AuthenticationError || err instanceof AuthorizationError;
  // Missing-header 401s are expected signed-out client traffic (the SPA
  // polls while showing Sign-in) logs at debug tier; present-but-invalid
  // credentials and all other auth failures stay warn.
  const isMissingAuthHeader = err instanceof AuthenticationError && err.message === "Missing Authorization header.";
  logEvent(isMissingAuthHeader ? "debug" : isAuthError ? "warn" : "error", "http.error", {
    correlationId,
    errorClass: err instanceof Error ? err.name : "UnknownError",
    message: err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300),
  });
  if (err instanceof AuthenticationError) {
    res.status(401).json({ error: err.message });
    return;
  }
  if (err instanceof AuthorizationError) {
    res.status(403).json({ error: err.message });
    return;
  }
  if (err instanceof GraphTokenUnavailableError) {
    res.status(401).json({ error: err.message, code: "GRAPH_TOKEN_UNAVAILABLE" });
    return;
  }
  if (err instanceof GraphApiError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  if (err instanceof WorkIQTokenUnavailableError) {
    res.status(401).json({ error: err.message, code: "WORKIQ_TOKEN_UNAVAILABLE" });
    return;
  }
  if (err instanceof WorkIQApiError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  if (err instanceof HermesOfflineError) {
    res.status(503).json({ error: err.message, code: "HERMES_OFFLINE" });
    return;
  }
  if (err instanceof HermesApiError) {
    res.status(err.statusCode >= 500 ? 502 : err.statusCode).json({ error: err.message });
    return;
  }
  res.status(500).json({ error: "Internal server error" });
}
