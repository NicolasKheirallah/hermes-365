import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import {
  ApprovalDecisionInputSchema,
  buildOpenApiDocument,
  CreateRunInputSchema,
  type AgentProfile,
  type HealthDetailed,
} from "@hermes365/contracts";
import { z } from "zod";
import {
  DiscussionOrchestrator,
  HermesCliBridge,
  ProjectService,
} from "@hermes365/project-management";
import {
  GraphApiError,
  GraphTokenUnavailableError,
  MicrosoftGraphClient,
} from "@hermes365/microsoft-graph";
import {
  AllowlistPolicy,
  AuthenticationError,
  AuthorizationError,
  EntraJwtVerifier,
  sanitizeForTeams,
  type VerifiedPrincipal,
} from "@hermes365/auth";
import {
  discoverHermesArtifacts,
  discoverHermesProfiles,
  discoverHermesSkills,
  HermesApiError,
  HermesGatewayClient,
  HermesOfflineError,
  readHermesArtifactContent,
  readHermesMemories,
  readHermesSkillContent,
  writeHermesMemory,
} from "@hermes365/hermes-client";
import type { Hermes365Store } from "@hermes365/persistence";
import {
  buildApprovalDecisionReceiptCard,
  TeamsBotHandler,
  type ProactiveSender,
  type TeamsActivity,
} from "@hermes365/teams-adapter";
import type { IntegrationConfig } from "./config.js";
import type { TunnelProvider } from "./tunnel.js";

export interface AuthenticatedRequest extends Request {
  principal?: VerifiedPrincipal;
  correlationId?: string;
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
  /** Optional override for Hermes CLI bridge (project/kanban) */
  cliBridge?: HermesCliBridge;
  /** Optional local bearer token for loopback /local/diagnostics defense-in-depth */
  localDiagToken?: string;
  /** Optional override for built web SPA directory served at /app/* */
  webDistDir?: string;
  /** Optional hook to verify Bot Framework JWT on /api/messages (defaults to strict Bearer presence check when not wired to Bot SDK) */
  verifyBotRequest?: (req: Request) => Promise<void>;
}

const SERVICE_VERSION = "0.1.0";

export function createIntegrationApp(deps: IntegrationAppDeps): {
  app: Express;
  diagApp: Express;
} {
  const app = express();
  const diagApp = express();
  let activeRunsCount = 0;

  // Real-time SSE Event Bus broadcasting cross-surface updates to all open Teams Tabs
  const sseClients = new Set<Response>();
  const broadcastEvent = (event: { type: string; payload: Record<string, unknown> }) => {
    const line = `event: ${event.type}\ndata: ${JSON.stringify({ ...event, timestamp: new Date().toISOString() })}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(line);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const cliBridge = deps.cliBridge ?? new HermesCliBridge();

  const getChiefOfStaffSlug = () =>
    deps.store.getSetting("chief_of_staff_slug") ?? deps.config.defaultChiefOfStaffSlug;

  const getProfiles =
    deps.discoverProfiles ??
    (() =>
      discoverHermesProfiles({
        hermesHome: deps.config.hermesHome,
        chiefOfStaffSlug: getChiefOfStaffSlug(),
      }));

  const botHandler = new TeamsBotHandler({
    store: deps.store,
    allowlist: deps.allowlist,
    hermesClient: deps.hermesClient,
    getProfiles,
    defaultChiefOfStaffSlug: deps.config.defaultChiefOfStaffSlug,
    proactiveSender: deps.proactiveSender,
    publicBaseUrl: deps.config.publicBaseUrl,
    approvalTtlSeconds: deps.config.approvalTtlSeconds,
    onEvent: broadcastEvent,
    onCreateKanbanTask: async (params) => {
      await cliBridge.createKanbanTask(params);
    },
    onPauseResume: async (action) => {
      if (action === "pause") await cliBridge.pauseHermes();
      else await cliBridge.resumeHermes();
    },
  });

  // Security headers & correlation ID middleware
  app.use((req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const corr = (req.headers["x-correlation-id"] as string | undefined) || randomUUID();
    req.correlationId = corr;
    res.setHeader("X-Correlation-Id", corr);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https:",
        "font-src 'self' data:",
        "connect-src 'self' https://login.microsoftonline.com https://graph.microsoft.com",
        "frame-ancestors https://teams.microsoft.com https://*.teams.microsoft.com https://*.cloud.microsoft https://*.office.com",
      ].join("; ")
    );
    next();
  });

  // Strict 1 MB JSON body limit
  app.use(express.json({ limit: "1mb" }));

  // Simple sliding-window rate limiter (120 req/min per IP)
  const hits = new Map<string, { count: number; resetAt: number }>();
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === "/healthz") return next();
    const key = req.ip ?? "unknown";
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || now > entry.resetAt) {
      hits.set(key, { count: 1, resetAt: now + 60_000 });
      return next();
    }
    entry.count += 1;
    if (entry.count > 120) {
      res.status(429).json({ error: "Rate limit exceeded" });
      return;
    }
    next();
  });

  // Minimal public liveness probe (never leaks internal versions/paths)
  app.get("/healthz", (_req: Request, res: Response) => {
    res.json({ status: "ok" });
  });

  // Public non-secret OAuth client config for Teams Tab & Web SPA MSAL NAA bootstrap
  app.get("/app-config.json", (_req: Request, res: Response) => {
    let publicHost = "";
    try {
      publicHost = new URL(deps.config.publicBaseUrl).host;
    } catch {
      publicHost = "";
    }
    res.json({
      entraClientId: deps.config.entraClientId,
      entraTenantId: deps.config.entraTenantId,
      publicHost,
    });
  });

  // Serve built React + Fluent UI v9 SPA (Teams Tab & Standalone Web) under /app/*
  const webDistDir = deps.webDistDir ?? resolve(process.cwd(), "apps/web/dist");
  if (existsSync(webDistDir)) {
    app.use("/app", express.static(webDistDir, { index: "index.html" }));
    app.get("/app/{*splat}", (_req: Request, res: Response) => {
      res.sendFile(resolve(webDistDir, "index.html"));
    });
  }

  // Bot Framework webhook ingress (/api/messages)
  app.post("/api/messages", async (req: Request, res: Response) => {
    try {
      if (deps.verifyBotRequest) {
        await deps.verifyBotRequest(req);
      } else {
        const auth = req.headers.authorization;
        if (!auth || !auth.toLowerCase().startsWith("bearer ")) {
          res.status(401).json({ error: "Missing Bot Framework Bearer token" });
          return;
        }
      }
      const result = await botHandler.handleActivity(req.body as TeamsActivity);
      res.status(result.status).json(result.body);
    } catch (err) {
      handleError(err, res);
    }
  });

  // Fail-closed Entra ID JWT + Owner Allowlist middleware for /api/v1/*
  const requireEntraAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      req.principal = await deps.jwtVerifier.verifyBearerHeader(req.headers.authorization);
      next();
    } catch (err) {
      handleError(err, res);
    }
  };

  app.get("/api/v1/openapi.json", requireEntraAuth, (_req: AuthenticatedRequest, res: Response) => {
    res.json(buildOpenApiDocument(deps.config.publicBaseUrl));
  });

  const buildDetailedHealth = async (): Promise<HealthDetailed> => {
    const now = new Date().toISOString();
    const [hermes, tunnel] = await Promise.all([
      deps.hermesClient.probeCapabilities(),
      deps.tunnelProvider.probeStatus(),
    ]);
    const agents = getProfiles();
    const pendingApprovals = deps.store.listPendingApprovals();

    const status: HealthDetailed["status"] = !hermes.gatewayReachable
      ? "offline"
      : tunnel.provider !== "none" && !tunnel.connected
        ? "degraded"
        : "healthy";

    return {
      status,
      serviceVersion: SERVICE_VERSION,
      hermes,
      tunnel,
      discoveredAgentsCount: {
        value: agents.length,
        unit: "profiles",
        provenance: "measured",
        observedAt: now,
      },
      pendingApprovalsCount: {
        value: pendingApprovals.length,
        unit: "approvals",
        provenance: "measured",
        observedAt: now,
      },
      activeRunsCount: {
        value: activeRunsCount,
        unit: "runs",
        provenance: "measured",
        observedAt: now,
      },
      checkedAt: now,
    };
  };

  app.get("/api/v1/health", requireEntraAuth, async (_req: AuthenticatedRequest, res: Response) => {
    res.json(await buildDetailedHealth());
  });

  app.get("/api/v1/agents", requireEntraAuth, (_req: AuthenticatedRequest, res: Response) => {
    res.json({ agents: getProfiles() });
  });

  app.get("/api/v1/agents/:slug", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const found = getProfiles().find((p) => p.slug === req.params.slug);
    if (!found) {
      res.status(404).json({ error: "Agent profile not found" });
      return;
    }
    res.json(found);
  });

  app.get("/api/v1/models/options", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const profile =
      typeof req.query.profile === "string" && /^[a-zA-Z0-9._-]+$/.test(req.query.profile)
        ? req.query.profile
        : undefined;
    try {
      const options = await deps.hermesClient.getModelOptions(profile);
      res.json(options);
    } catch (err) {
      handleError(err, res);
    }
  });

  const UpdateAgentModelBody = z.object({
    model: z.string().min(1).max(200).regex(/^[a-zA-Z0-9._:/-]+$/),
    provider: z.string().min(1).max(100).regex(/^[a-zA-Z0-9._-]+$/).optional(),
  });

  app.patch("/api/v1/agents/:slug/model", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const slug = String(req.params.slug);
    const exists = getProfiles().some((p) => p.slug === slug);
    if (!exists) {
      res.status(404).json({ error: "Agent profile not found" });
      return;
    }
    const parsed = UpdateAgentModelBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid model payload", details: parsed.error.flatten() });
      return;
    }
    try {
      await cliBridge.setProfileModel({
        profileSlug: slug,
        model: parsed.data.model,
        provider: parsed.data.provider,
      });
      deps.store.appendAuditEvent({
        correlationId: req.correlationId ?? randomUUID(),
        actorOid: req.principal!.oid,
        tenantId: req.principal!.tenantId,
        action: "agent.model.update",
        target: `${slug} -> ${parsed.data.model}`,
        outcome: "allowed",
        metadata: { provider: parsed.data.provider ?? null },
      });
      broadcastEvent({
        type: "agent.model_updated",
        payload: { slug, model: parsed.data.model, provider: parsed.data.provider ?? null },
      });
      const updated = getProfiles().find((p) => p.slug === slug);
      res.json(updated ?? { slug, model: parsed.data.model, provider: parsed.data.provider ?? null });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post("/api/v1/runs", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = CreateRunInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid run request", details: parsed.error.flatten() });
      return;
    }
    if (activeRunsCount >= deps.config.maxConcurrentRuns) {
      res.status(429).json({ error: "Maximum concurrent runs limit reached" });
      return;
    }

    const input = parsed.data;
    const profiles = getProfiles();
    if (!profiles.some((p) => p.slug === input.profileSlug)) {
      res.status(404).json({ error: `Unknown Hermes profile: ${input.profileSlug}` });
      return;
    }

    try {
      activeRunsCount += 1;
      const run = await deps.hermesClient.createRun({
        ...input,
        correlationId: input.correlationId ?? req.correlationId,
        idempotencyKey: input.idempotencyKey ?? req.correlationId,
      });

      deps.store.appendAuditEvent({
        correlationId: req.correlationId ?? randomUUID(),
        actorOid: req.principal!.oid,
        tenantId: req.principal!.tenantId,
        projectId: input.projectId ?? null,
        action: "run.create",
        target: input.profileSlug,
        outcome: "allowed",
        metadata: { runId: run.runId },
      });

      res.status(202).json(run);
    } catch (err) {
      handleError(err, res);
    } finally {
      activeRunsCount = Math.max(0, activeRunsCount - 1);
    }
  });

  app.get(
    "/api/v1/runs/:runId/events",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const profile = typeof req.query.profile === "string" ? req.query.profile : "";
      if (!profile || !/^[a-zA-Z0-9._-]+$/.test(profile)) {
        res.status(400).json({ error: "Valid query parameter ?profile=<slug> is required" });
        return;
      }

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      const controller = new AbortController();
      req.on("close", () => controller.abort());

      try {
        for await (const evt of deps.hermesClient.streamRunEvents(
          profile,
          String(req.params.runId),
          controller.signal
        )) {
          const sanitized =
            evt.type === "delta"
              ? { ...evt, text: sanitizeForTeams(evt.text) }
              : evt.type === "completed"
                ? { ...evt, outputText: sanitizeForTeams(evt.outputText) }
                : evt;
          res.write(`event: ${sanitized.type}\ndata: ${JSON.stringify(sanitized)}\n\n`);
        }
        res.end();
      } catch (err) {
        if (!res.headersSent) {
          handleError(err, res);
        } else {
          res.write(
            `event: failed\ndata: ${JSON.stringify({ type: "failed", runId: req.params.runId, error: err instanceof Error ? err.message : "Stream error" })}\n\n`
          );
          res.end();
        }
      }
    }
  );

  app.get("/api/v1/approvals", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
    res.json({ approvals: deps.store.listPendingApprovals(projectId) });
  });

  app.post(
    "/api/v1/approvals/:id/decide",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = ApprovalDecisionInputSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid approval decision", details: parsed.error.flatten() });
        return;
      }

      const approvalId = String(req.params.id);
      const updated = deps.store.decideApprovalAtomic({
        id: approvalId,
        nonce: parsed.data.nonce,
        decision: parsed.data.decision,
        decidedByOid: req.principal!.oid,
        reason: parsed.data.reason,
      });

      if (!updated) {
        deps.store.appendAuditEvent({
          correlationId: req.correlationId ?? randomUUID(),
          actorOid: req.principal!.oid,
          tenantId: req.principal!.tenantId,
          action: "approval.decide",
          target: approvalId,
          approvalId,
          outcome: "denied",
          metadata: { reason: "invalid_nonce_or_already_decided" },
        });
        res.status(409).json({ error: "Approval already decided, expired, or invalid nonce" });
        return;
      }

      try {
        await deps.hermesClient.submitApproval(updated.profileSlug, updated.runId, {
          approvalId: updated.id,
          approved: parsed.data.decision === "approved",
          reason: parsed.data.reason,
        });
      } catch (err) {
        handleError(err, res);
        return;
      }

      deps.store.appendAuditEvent({
        correlationId: req.correlationId ?? randomUUID(),
        actorOid: req.principal!.oid,
        tenantId: req.principal!.tenantId,
        projectId: updated.projectId,
        action: `approval.${parsed.data.decision}`,
        target: updated.resourceTarget,
        approvalId: updated.id,
        outcome: "allowed",
      });

      broadcastEvent({
        type: "approval.decided",
        payload: { approvalId: updated.id, status: updated.status },
      });

      // Update the original Teams Adaptive Card in-place if it was sent to Teams
      const teamsRef = deps.store.getApprovalTeamsRef(updated.id);
      if (teamsRef && deps.proactiveSender.updateActivity) {
        await deps.proactiveSender
          .updateActivity({
            ...teamsRef,
            card: buildApprovalDecisionReceiptCard(updated),
          })
          .catch(() => undefined);
      }

      res.json(updated);
    }
  );

  const projectService = new ProjectService(deps.store, cliBridge);
  const discussionOrchestrator = new DiscussionOrchestrator(deps.hermesClient);

  // Real-time cross-surface event stream for open Teams Tabs / Web SPA
  app.get("/api/v1/events", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.write(`event: connected\ndata: ${JSON.stringify({ timestamp: new Date().toISOString() })}\n\n`);
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
  });

  // Agent Session history, CRUD, model lock, skills, toolsets, and profile models
  app.get("/api/v1/agents/:slug/sessions", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const sessions = await deps.hermesClient.listSessions(String(req.params.slug));
      res.json({ sessions });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post("/api/v1/agents/:slug/sessions", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const created = await deps.hermesClient.createSession(String(req.params.slug), req.body ?? {});
      res.status(201).json(created);
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get("/api/v1/agents/:slug/sessions/:sessionId", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      res.json(await deps.hermesClient.getSession(String(req.params.slug), String(req.params.sessionId)));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.patch("/api/v1/agents/:slug/sessions/:sessionId", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      res.json(await deps.hermesClient.updateSession(String(req.params.slug), String(req.params.sessionId), req.body ?? {}));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.delete("/api/v1/agents/:slug/sessions/:sessionId", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      await deps.hermesClient.deleteSession(String(req.params.slug), String(req.params.sessionId));
      res.json({ ok: true });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post("/api/v1/agents/:slug/sessions/:sessionId/model", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = z.object({ model: z.string().min(1).max(200) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid model payload" });
      return;
    }
    try {
      await deps.hermesClient.lockSessionModel(String(req.params.slug), String(req.params.sessionId), parsed.data.model);
      res.json({ ok: true });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get("/api/v1/skills", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const profileSlug =
      typeof req.query.profile === "string" && /^[a-zA-Z0-9._-]+$/.test(req.query.profile)
        ? req.query.profile
        : undefined;
    const skills = discoverHermesSkills({
      hermesHome: deps.config.hermesHome,
      profileSlug,
    });
    res.json({ skills });
  });

  app.get("/api/v1/skills/:skillSlug", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const profileSlug =
      typeof req.query.profile === "string" && /^[a-zA-Z0-9._-]+$/.test(req.query.profile)
        ? req.query.profile
        : undefined;
    const detail = readHermesSkillContent({
      hermesHome: deps.config.hermesHome,
      slug: String(req.params.skillSlug),
      profileSlug,
    });
    if (!detail) {
      res.status(404).json({ error: "Skill not found" });
      return;
    }
    res.json(detail);
  });

  app.get("/api/v1/agents/:slug/skills", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const skills = discoverHermesSkills({
      hermesHome: deps.config.hermesHome,
      profileSlug: String(req.params.slug),
    });
    res.json({ skills });
  });

  app.get("/api/v1/agents/:slug/toolsets", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      res.json(await deps.hermesClient.listToolsets(String(req.params.slug)));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get("/api/v1/agents/:slug/models", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      res.json(await deps.hermesClient.listProfileModels(String(req.params.slug)));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get("/api/v1/runs/active", requireEntraAuth, (_req: AuthenticatedRequest, res: Response) => {
    res.json({ runs: deps.store.listActiveRuns() });
  });

  app.get("/api/v1/runs/:runId", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const profile = typeof req.query.profile === "string" && req.query.profile ? req.query.profile : deps.config.defaultChiefOfStaffSlug;
    try {
      res.json(await deps.hermesClient.getRun(profile, String(req.params.runId)));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get("/api/v1/agents/:slug/sessions/:sessionId/messages", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const messages = await deps.hermesClient.getSessionMessages(
        String(req.params.slug),
        String(req.params.sessionId)
      );
      res.json({ messages });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post("/api/v1/agents/:slug/sessions/:sessionId/fork", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const forked = await deps.hermesClient.forkSession(
        String(req.params.slug),
        String(req.params.sessionId)
      );
      res.status(201).json(forked);
    } catch (err) {
      handleError(err, res);
    }
  });

  // Global Hermes emergency stop (pause/resume)
  app.post("/api/v1/system/:action", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const action = String(req.params.action);
    if (action !== "pause" && action !== "resume") {
      res.status(400).json({ error: "Action must be pause or resume" });
      return;
    }
    try {
      const result = action === "pause" ? await cliBridge.pauseHermes() : await cliBridge.resumeHermes();
      broadcastEvent({ type: `system.${action}d`, payload: { actorOid: req.principal!.oid } });
      deps.store.appendAuditEvent({
        correlationId: req.correlationId ?? randomUUID(),
        actorOid: req.principal!.oid,
        tenantId: req.principal!.tenantId,
        action: `system.${action}`,
        target: "hermes-gateway",
        outcome: "allowed",
      });
      res.json({ ok: true, output: result.stdout });
    } catch (err) {
      handleError(err, res);
    }
  });

  // Kanban task transitions & swarms
  app.post("/api/v1/projects/:id/kanban/tasks/:taskId/:action", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const action = String(req.params.action);
    if (action !== "complete" && action !== "block" && action !== "unblock" && action !== "request-review") {
      res.status(400).json({ error: "Invalid Kanban transition action" });
      return;
    }
    try {
      const result = await cliBridge.transitionKanbanTask(
        project.hermesKanbanBoard ?? "default",
        String(req.params.taskId),
        action
      );
      broadcastEvent({ type: "kanban.updated", payload: { projectId: project.id, taskId: req.params.taskId, action } });
      res.json({ ok: true, output: result.stdout });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post("/api/v1/projects/:id/kanban/swarm", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const parsed = z.object({ goal: z.string().min(1).max(4000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid swarm goal" });
      return;
    }
    try {
      const result = await cliBridge.launchKanbanSwarm({
        boardSlug: project.hermesKanbanBoard ?? "default",
        goal: parsed.data.goal,
      });
      broadcastEvent({ type: "kanban.swarm_launched", payload: { projectId: project.id } });
      res.status(201).json({ ok: true, output: result.stdout });
    } catch (err) {
      handleError(err, res);
    }
  });

  let lastProjectSyncMs = 0;
  app.get("/api/v1/projects", requireEntraAuth, async (_req: AuthenticatedRequest, res: Response) => {
    const now = Date.now();
    if (now - lastProjectSyncMs > 30_000) {
      lastProjectSyncMs = now;
      try {
        await projectService.importFromHermes();
      } catch {
        // Non-fatal: fall back to persisted projects if CLI unavailable
      }
    }
    res.json({ projects: projectService.listProjects() });
  });

  app.post("/api/v1/projects/import-hermes", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const imported = await projectService.importFromHermes();
      deps.store.appendAuditEvent({
        correlationId: req.correlationId ?? randomUUID(),
        actorOid: req.principal!.oid,
        tenantId: req.principal!.tenantId,
        action: "project.import_hermes",
        target: `${imported.length} projects`,
        outcome: "allowed",
      });
      res.json({ projects: imported });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get("/api/v1/projects/by-channel/:channelId", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const found = projectService.resolveByTeamsChannel(String(req.params.channelId));
    if (!found) {
      res.status(404).json({ error: "No project bound to this Teams channel" });
      return;
    }
    res.json(found);
  });

  const UpsertProjectBody = z.object({
    id: z.string().optional(),
    slug: z.string().min(1).max(128).regex(/^[a-z0-9-]+$/),
    name: z.string().min(1).max(200),
    description: z.string().default(""),
    status: z.enum(["active", "paused", "archived"]).default("active"),
    priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
    hermesProjectSlug: z.string().nullable().default(null),
    hermesKanbanBoard: z.string().nullable().default("default"),
    teamsChannelId: z.string().nullable().default(null),
    teamsTeamId: z.string().nullable().default(null),
    localWorkspacePath: z.string().nullable().default(null),
    gitRepoPath: z.string().nullable().default(null),
    sharepointSiteId: z.string().nullable().default(null),
    approvalPolicy: z.enum(["strict", "standard", "high_autonomy"]).default("standard"),
    chiefAgentSlug: z.string().default("chief-of-staff"),
  });

  app.post("/api/v1/projects", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = UpsertProjectBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid project payload", details: parsed.error.flatten() });
      return;
    }
    const project = projectService.upsertProject(parsed.data);
    res.status(201).json(project);
  });

  app.get("/api/v1/projects/:id/kanban", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    try {
      const boardSlug = project.hermesKanbanBoard ?? "default";
      const tasks = await cliBridge.listKanbanTasks(boardSlug);
      res.json({ boardSlug, tasks });
    } catch (err) {
      handleError(err, res);
    }
  });

  const CreateTaskBody = z.object({
    title: z.string().min(1).max(300),
    body: z.string().max(16_000).optional(),
    assignee: z.string().max(128).optional(),
  });

  app.post("/api/v1/projects/:id/kanban/tasks", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const parsed = CreateTaskBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid task payload", details: parsed.error.flatten() });
      return;
    }
    try {
      const result = await cliBridge.createKanbanTask({
        boardSlug: project.hermesKanbanBoard ?? "default",
        ...parsed.data,
      });
      res.status(201).json({ ok: true, output: result.stdout });
    } catch (err) {
      handleError(err, res);
    }
  });

  const DiscussionBody = z.object({
    topic: z.string().min(1).max(4000),
    participants: z.array(z.string().min(1)).min(2).max(6),
    rounds: z.number().int().min(1).max(3).default(1),
    synthesizerSlug: z.string().optional(),
  });

  app.get("/api/v1/projects/:id/discussions", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ discussions: deps.store.listProjectDiscussions(String(req.params.id)) });
  });

  app.post("/api/v1/projects/:id/discussions", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const parsed = DiscussionBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid discussion request", details: parsed.error.flatten() });
      return;
    }
    try {
      const result = await discussionOrchestrator.runDiscussion({
        discussionId: randomUUID(),
        projectId: project.id,
        topic: parsed.data.topic,
        participants: parsed.data.participants,
        rounds: parsed.data.rounds,
        synthesizerSlug: parsed.data.synthesizerSlug ?? project.chiefAgentSlug,
      });
      deps.store.saveProjectDiscussion({
        projectId: project.id,
        topic: parsed.data.topic,
        participants: parsed.data.participants,
        turns: result.turns.map((t) => ({ profileSlug: t.profileSlug, output: t.text })),
        createdByOid: req.principal!.oid,
      });
      res.json(result);
    } catch (err) {
      handleError(err, res);
    }
  });

  const DecisionBody = z.object({
    title: z.string().min(1).max(300),
    rationale: z.string().min(1).max(16_000),
    sourceUrl: z.string().url().optional(),
  });

  app.get("/api/v1/projects/:id/decisions", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ decisions: deps.store.listDecisions(String(req.params.id)) });
  });

  app.post("/api/v1/projects/:id/decisions", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = DecisionBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid decision payload", details: parsed.error.flatten() });
      return;
    }
    const created = deps.store.recordDecision({
      projectId: String(req.params.id),
      title: parsed.data.title,
      rationale: parsed.data.rationale,
      sourceUrl: parsed.data.sourceUrl ?? null,
      recordedByOid: req.principal!.oid,
    });
    res.status(201).json(created);
  });

  app.post("/api/v1/runs/:runId/steer", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({ profileSlug: z.string().min(1), message: z.string().min(1).max(16_000) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid steer payload", details: parsed.error.flatten() });
      return;
    }
    try {
      await deps.hermesClient.steerRun(parsed.data.profileSlug, String(req.params.runId), parsed.data.message);
      res.json({ ok: true });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post("/api/v1/runs/:runId/stop", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({ profileSlug: z.string().min(1) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid stop payload" });
      return;
    }
    try {
      await deps.hermesClient.stopRun(parsed.data.profileSlug, String(req.params.runId));
      res.json({ ok: true });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post("/api/v1/runs/:runId/clarify", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({ profileSlug: z.string().min(1), answer: z.string().min(1).max(16_000) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid clarify payload" });
      return;
    }
    try {
      await deps.hermesClient.submitClarification(parsed.data.profileSlug, String(req.params.runId), parsed.data.answer);
      res.json({ ok: true });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get("/api/v1/jobs", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const profile = typeof req.query.profile === "string" && req.query.profile ? req.query.profile : deps.config.defaultChiefOfStaffSlug;
    try {
      const jobs = await deps.hermesClient.listJobs(profile);
      res.json({ profile, jobs });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post("/api/v1/jobs/:jobId/:action", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const action = String(req.params.action);
    if (action !== "pause" && action !== "resume" && action !== "run") {
      res.status(400).json({ error: "Action must be pause, resume, or run" });
      return;
    }
    const profile = typeof req.body?.profileSlug === "string" ? req.body.profileSlug : deps.config.defaultChiefOfStaffSlug;
    try {
      await deps.hermesClient.controlJob(profile, String(req.params.jobId), action);
      res.json({ ok: true });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get("/api/v1/projects/:id/sharepoint", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project || !project.sharepointSiteId) {
      res.status(404).json({ error: "Project not found or no SharePoint site linked" });
      return;
    }
    const graphToken = req.headers["x-graph-access-token"];
    if (typeof graphToken !== "string" || !graphToken.trim()) {
      res.status(401).json({ error: "Delegated X-Graph-Access-Token header required" });
      return;
    }
    try {
      const graph = new MicrosoftGraphClient({
        accessToken: graphToken,
        allowedSiteIds: [project.sharepointSiteId],
      });
      const items = await graph.listSiteDocuments(project.sharepointSiteId);
      res.json({ siteId: project.sharepointSiteId, items });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post("/api/v1/projects/:id/planner/push", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = req.headers["x-graph-access-token"];
    if (typeof graphToken !== "string" || !graphToken.trim()) {
      res.status(401).json({ error: "Delegated X-Graph-Access-Token header required" });
      return;
    }
    const schema = z.object({
      planId: z.string().min(1),
      bucketId: z.string().min(1),
      title: z.string().min(1),
      kanbanTaskId: z.string().min(1),
      dueDateTime: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid Planner push payload" });
      return;
    }
    try {
      const existing = deps.store.getPlannerMapping(parsed.data.kanbanTaskId);
      if (existing) {
        res.status(200).json({
          plannerTaskId: existing.plannerTaskId,
          kanbanTaskId: existing.kanbanTaskId,
          direction: "one_way_kanban_to_planner",
          idempotentHit: true,
        });
        return;
      }
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      const created = await graph.pushKanbanMilestoneToPlanner(parsed.data);
      deps.store.savePlannerMapping({
        kanbanTaskId: parsed.data.kanbanTaskId,
        plannerTaskId: created.plannerTaskId,
        planId: parsed.data.planId,
        bucketId: parsed.data.bucketId,
      });
      res.status(201).json({ ...created, idempotentHit: false });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post("/api/v1/projects/:id/outlook/draft", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = req.headers["x-graph-access-token"];
    if (typeof graphToken !== "string" || !graphToken.trim()) {
      res.status(401).json({ error: "Delegated X-Graph-Access-Token header required" });
      return;
    }
    const schema = z.object({
      toRecipients: z.array(z.string().email()).min(1),
      subject: z.string().min(1).max(255),
      bodyText: z.string().min(1).max(32_000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid Outlook draft payload" });
      return;
    }
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      const draft = await graph.createEmailDraft(parsed.data);
      res.status(201).json(draft);
    } catch (err) {
      handleError(err, res);
    }
  });

  // Jobs full CRUD + control
  app.post("/api/v1/jobs", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      profileSlug: z.string().min(1).default(deps.config.defaultChiefOfStaffSlug),
      name: z.string().min(1).max(200),
      schedule: z.string().min(1).max(120),
      prompt: z.string().min(1).max(16_000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid job payload", details: parsed.error.flatten() });
      return;
    }
    try {
      const created = await deps.hermesClient.createJob(parsed.data.profileSlug, {
        name: parsed.data.name,
        schedule: parsed.data.schedule,
        prompt: parsed.data.prompt,
      });
      res.status(201).json(created);
    } catch (err) {
      handleError(err, res);
    }
  });

  app.delete("/api/v1/jobs/:jobId", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const profile = typeof req.query.profile === "string" && req.query.profile ? req.query.profile : deps.config.defaultChiefOfStaffSlug;
    try {
      await deps.hermesClient.deleteJob(profile, String(req.params.jobId));
      res.json({ ok: true });
    } catch (err) {
      handleError(err, res);
    }
  });

  // Kanban boards, task show/assign/comment/decompose, worktrees, project archive
  app.get("/api/v1/projects/:id/kanban/boards", requireEntraAuth, async (_req: AuthenticatedRequest, res: Response) => {
    try {
      res.json({ boards: await cliBridge.listKanbanBoards() });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get("/api/v1/projects/:id/kanban/tasks/:taskId", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    try {
      const result = await cliBridge.showKanbanTask(project.hermesKanbanBoard ?? "default", String(req.params.taskId));
      res.json({ output: result.stdout });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post("/api/v1/projects/:id/kanban/tasks/:taskId/comment", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const parsed = z.object({ comment: z.string().min(1).max(8000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid comment" });
      return;
    }
    try {
      const result = await cliBridge.commentKanbanTask(project.hermesKanbanBoard ?? "default", String(req.params.taskId), parsed.data.comment);
      res.json({ ok: true, output: result.stdout });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post("/api/v1/projects/:id/kanban/tasks/:taskId/assign", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const parsed = z.object({ assignee: z.string().min(1).max(128) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid assignee" });
      return;
    }
    try {
      const result = await cliBridge.assignKanbanTask(project.hermesKanbanBoard ?? "default", String(req.params.taskId), parsed.data.assignee);
      res.json({ ok: true, output: result.stdout });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post("/api/v1/projects/:id/kanban/tasks/:taskId/decompose", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    try {
      const result = await cliBridge.decomposeKanbanTask(project.hermesKanbanBoard ?? "default", String(req.params.taskId));
      res.json({ ok: true, output: result.stdout });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get("/api/v1/projects/:id/worktrees", requireEntraAuth, async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await cliBridge.listWorktrees();
      const worktrees = result.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.toLowerCase().startsWith("no worktrees"))
        .map((line) => {
          const parts = line.split(/\s+/);
          return { branch: parts[0] ?? line, path: parts.slice(1).join(" ") || line };
        });
      res.json({ worktrees, output: result.stdout });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.delete("/api/v1/projects/:id", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const archived = deps.store.archiveProject(String(req.params.id));
    if (!archived) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    res.json({ ok: true, archived: true });
  });

  // Extended Microsoft Graph routes (Calendar, SharePoint search/read/write, Planner plans/buckets, Teams Activity)
  app.get("/api/v1/m365/calendar/upcoming", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = req.headers["x-graph-access-token"];
    if (typeof graphToken !== "string" || !graphToken.trim()) {
      res.status(401).json({ error: "Delegated X-Graph-Access-Token header required" });
      return;
    }
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      res.json({ events: await graph.listUpcomingCalendarEvents(10) });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get("/api/v1/m365/sharepoint/sites", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = req.headers["x-graph-access-token"];
    if (typeof graphToken !== "string" || !graphToken.trim()) {
      res.status(401).json({ error: "Delegated X-Graph-Access-Token header required" });
      return;
    }
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      res.json({ sites: await graph.searchSharePointSites(String(req.query.q ?? "*")) });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get("/api/v1/projects/:id/sharepoint/items/:itemId", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project || !project.sharepointSiteId) {
      res.status(404).json({ error: "Project not found or no SharePoint site linked" });
      return;
    }
    const graphToken = req.headers["x-graph-access-token"];
    if (typeof graphToken !== "string" || !graphToken.trim()) {
      res.status(401).json({ error: "Delegated X-Graph-Access-Token header required" });
      return;
    }
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken, allowedSiteIds: [project.sharepointSiteId] });
      const content = await graph.readDocumentAsUntrustedData(project.sharepointSiteId, String(req.params.itemId));
      res.json({ content });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post("/api/v1/projects/:id/sharepoint/documents", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project || !project.sharepointSiteId) {
      res.status(404).json({ error: "Project not found or no SharePoint site linked" });
      return;
    }
    const graphToken = req.headers["x-graph-access-token"];
    if (typeof graphToken !== "string" || !graphToken.trim()) {
      res.status(401).json({ error: "Delegated X-Graph-Access-Token header required" });
      return;
    }
    const parsed = z.object({ path: z.string().min(1).max(300), content: z.string().max(500_000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid SharePoint document payload" });
      return;
    }
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken, allowedSiteIds: [project.sharepointSiteId] });
      const created = await graph.createSharePointDocument(project.sharepointSiteId, parsed.data.path, parsed.data.content);
      res.status(201).json(created);
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get("/api/v1/m365/planner/plans", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = req.headers["x-graph-access-token"];
    if (typeof graphToken !== "string" || !graphToken.trim()) {
      res.status(401).json({ error: "Delegated X-Graph-Access-Token header required" });
      return;
    }
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      res.json({ plans: await graph.listPlannerPlans() });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get("/api/v1/m365/planner/plans/:planId/buckets", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = req.headers["x-graph-access-token"];
    if (typeof graphToken !== "string" || !graphToken.trim()) {
      res.status(401).json({ error: "Delegated X-Graph-Access-Token header required" });
      return;
    }
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      res.json({ buckets: await graph.listPlannerBuckets(String(req.params.planId)) });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post("/api/v1/m365/teams/activity-notification", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = req.headers["x-graph-access-token"];
    if (typeof graphToken !== "string" || !graphToken.trim()) {
      res.status(401).json({ error: "Delegated X-Graph-Access-Token header required" });
      return;
    }
    const parsed = z.object({
      topicValue: z.string().min(1).max(200),
      previewText: z.string().min(1).max(500),
      webUrl: z.string().url(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid activity notification payload" });
      return;
    }
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      await graph.sendTeamsActivityNotification({
        userId: req.principal!.oid,
        ...parsed.data,
      });
      res.status(202).json({ ok: true });
    } catch (err) {
      handleError(err, res);
    }
  });

  // Operations: On-demand SQLite hot backup & RBAC Principals
  app.post("/api/v1/system/backup", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const dest = resolve(deps.config.dbPath, `../backups/hermes365-${stamp}.db`);
      await deps.store.backupTo(dest);
      deps.store.appendAuditEvent({
        correlationId: req.correlationId ?? randomUUID(),
        actorOid: req.principal!.oid,
        tenantId: req.principal!.tenantId,
        action: "system.backup",
        target: dest,
        outcome: "allowed",
      });
      res.status(201).json({ ok: true, backupPath: dest });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get("/api/v1/principals", requireEntraAuth, (_req: AuthenticatedRequest, res: Response) => {
    res.json({ principals: deps.store.listPrincipals() });
  });

  app.post("/api/v1/principals", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = z.object({
      entraOid: z.string().min(1),
      displayName: z.string().default(""),
      email: z.string().default(""),
      role: z.enum(["owner", "collaborator", "viewer"]).default("viewer"),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid principal payload" });
      return;
    }
    deps.store.upsertPrincipal({
      ...parsed.data,
      tenantId: req.principal!.tenantId,
    });
    res.status(201).json({ ok: true });
  });

  app.delete("/api/v1/principals/:oid", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const deleted = deps.store.deletePrincipal(String(req.params.oid));
    res.status(deleted ? 200 : 404).json({ ok: deleted });
  });

  app.get("/api/v1/audit", requireEntraAuth, (_req: AuthenticatedRequest, res: Response) => {
    res.json({ events: deps.store.listAuditEvents(100) });
  });

  // Agent Memory (MEMORY.md / USER.md) — read/write strictly within profile memories/
  app.get("/api/v1/agents/:slug/memory", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const slug = String(req.params.slug);
    const files = readHermesMemories({ hermesHome: deps.config.hermesHome, profileSlug: slug });
    res.json({ profileSlug: slug, files });
  });

  app.put("/api/v1/agents/:slug/memory", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const slug = String(req.params.slug);
    const parsed = z.object({
      fileName: z.enum(["MEMORY.md", "USER.md"]),
      content: z.string().max(200_000),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid memory payload" });
      return;
    }
    const updated = writeHermesMemory({
      hermesHome: deps.config.hermesHome,
      profileSlug: slug,
      fileName: parsed.data.fileName,
      content: parsed.data.content,
    });
    if (!updated) {
      res.status(404).json({ error: "Profile not found or path rejected" });
      return;
    }
    deps.store.appendAuditEvent({
      correlationId: req.correlationId ?? randomUUID(),
      actorOid: req.principal!.oid,
      tenantId: req.principal!.tenantId,
      action: "agent.memory.update",
      target: `${slug}/${parsed.data.fileName}`,
      outcome: "allowed",
    });
    res.json({ file: updated });
  });

  // Artifacts browser (read-only from ~/.hermes/artifacts/ and profile artifacts)
  app.get("/api/v1/artifacts", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const profileSlug = typeof req.query.profile === "string" ? req.query.profile : undefined;
    const artifacts = discoverHermesArtifacts({
      hermesHome: deps.config.hermesHome,
      profileSlug,
    });
    res.json({ artifacts });
  });

  app.get("/api/v1/artifacts/:artifactId", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const artifact = readHermesArtifactContent({
      hermesHome: deps.config.hermesHome,
      artifactId: String(req.params.artifactId),
    });
    if (!artifact) {
      res.status(404).json({ error: "Artifact not found or not previewable" });
      return;
    }
    res.json(artifact);
  });

  // Chief of Staff selector (persisted in SQLite app_settings)
  app.post("/api/v1/config/chief-of-staff", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = z.object({ profileSlug: z.string().regex(/^[a-zA-Z0-9._-]+$/) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid profileSlug" });
      return;
    }
    deps.store.setSetting("chief_of_staff_slug", parsed.data.profileSlug);
    deps.store.appendAuditEvent({
      correlationId: req.correlationId ?? randomUUID(),
      actorOid: req.principal!.oid,
      tenantId: req.principal!.tenantId,
      action: "config.chief_of_staff.update",
      target: parsed.data.profileSlug,
      outcome: "allowed",
    });
    broadcastEvent({ type: "config.updated", payload: { chiefOfStaffSlug: parsed.data.profileSlug } });
    res.json({ ok: true, chiefOfStaffSlug: parsed.data.profileSlug });
  });

  // Project metadata update (SharePoint, Git repo, status, approval policy)
  app.patch("/api/v1/projects/:id", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const existing = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!existing) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const parsed = z.object({
      name: z.string().min(1).max(160).optional(),
      description: z.string().max(4000).optional(),
      status: z.enum(["active", "paused", "archived"]).optional(),
      priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
      gitRepoPath: z.string().max(500).nullable().optional(),
      localWorkspacePath: z.string().max(500).nullable().optional(),
      sharepointSiteId: z.string().max(300).nullable().optional(),
      approvalPolicy: z.enum(["strict", "standard", "high_autonomy"]).optional(),
      chiefAgentSlug: z.string().regex(/^[a-zA-Z0-9._-]+$/).optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid project patch", details: parsed.error.flatten() });
      return;
    }
    const updated = deps.store.upsertProject({
      ...existing,
      ...parsed.data,
    });
    broadcastEvent({ type: "project.updated", payload: { projectId: updated.id } });
    res.json({ project: updated });
  });

  // Test proactive Teams delivery from Diagnostics
  app.post("/api/v1/teams/test-proactive", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const mapping = deps.store.listLatestConversationMapping();
    if (!mapping) {
      res.status(404).json({
        error: "No Teams conversation reference stored yet. Send one message to the Hermes 365 bot in Teams first.",
      });
      return;
    }
    try {
      await deps.proactiveSender.send({
        conversationId: mapping.conversationId,
        serviceUrl: mapping.serviceUrl,
        text: `Hermes 365 proactive delivery check succeeded at ${new Date().toLocaleTimeString()}.`,
      });
      deps.store.appendAuditEvent({
        correlationId: req.correlationId ?? randomUUID(),
        actorOid: req.principal!.oid,
        tenantId: req.principal!.tenantId,
        action: "teams.proactive.test",
        target: mapping.conversationId,
        outcome: "allowed",
      });
      res.json({ ok: true, conversationId: mapping.conversationId });
    } catch (err) {
      handleError(err, res);
    }
  });

  // Loopback-only diagnostics app for the Phase 5 macOS companion
  diagApp.get("/local/diagnostics", async (req: Request, res: Response) => {
    if (deps.localDiagToken && req.headers.authorization !== `Bearer ${deps.localDiagToken}`) {
      res.status(401).json({ error: "Unauthorized local diagnostics access" });
      return;
    }
    res.json(await buildDetailedHealth());
  });

  diagApp.get("/local/approvals", (req: Request, res: Response) => {
    if (deps.localDiagToken && req.headers.authorization !== `Bearer ${deps.localDiagToken}`) {
      res.status(401).json({ error: "Unauthorized local diagnostics access" });
      return;
    }
    res.json({ approvals: deps.store.listPendingApprovals() });
  });

  diagApp.post("/local/approvals/:id/decision", express.json(), (req: Request, res: Response) => {
    if (deps.localDiagToken && req.headers.authorization !== `Bearer ${deps.localDiagToken}`) {
      res.status(401).json({ error: "Unauthorized local diagnostics access" });
      return;
    }
    const parsed = ApprovalDecisionInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid approval decision" });
      return;
    }
    const decided = deps.store.decideApprovalAtomic({
      id: String(req.params.id),
      nonce: parsed.data.nonce,
      decision: parsed.data.decision,
      decidedByOid: "local-macos-companion",
      reason: parsed.data.reason ?? "Decided via macOS companion",
    });
    if (!decided) {
      res.status(409).json({ error: "Approval already decided, expired, or invalid nonce" });
      return;
    }
    broadcastEvent({ type: "approval.decided", payload: { id: decided.id, status: decided.status } });
    res.json({ approval: decided });
  });

  return { app, diagApp };
}

function handleError(err: unknown, res: Response): void {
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
