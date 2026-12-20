import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { ApprovalDecisionInputSchema } from "@hermes365/contracts";
import { computeApprovalPayloadHash } from "@hermes365/auth";
import { logEvent } from "../logger.js";
import type { ApiContext } from "./context.js";

export function buildDiagApp(ctx: ApiContext): { diagApp: Express; localDiagToken: string } {
  const {
    deps,
    events: { broadcastEvent },
    approvals: { forwardApprovalDecision, updateApprovalCard },
    health: { buildDetailedHealth },
  } = ctx;
  const diagApp = express();

  // Loopback-only diagnostics app for the Phase 5 macOS companion
  diagApp.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'none'");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    next();
  });

  // Fail closed by default: when no token is supplied (direct factory use in
  // tests), generate an ephemeral one and return it to the caller.
  const resolvedDiagToken = deps.localDiagToken ?? randomBytes(32).toString("hex");
  if (!deps.localDiagToken) {
    logEvent("warn", "diagnostics.ephemeral_token_generated", {
      detail: "No localDiagToken supplied to createIntegrationApp; generated an ephemeral token (returned to caller).",
    });
  }
  const diagHits = new Map<string, { count: number; resetAt: number }>();
  diagApp.use((req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = req.ip ?? "unknown";
    const entry = diagHits.get(key);
    if (!entry || now > entry.resetAt) {
      diagHits.set(key, { count: 1, resetAt: now + 60_000 });
      return next();
    }
    entry.count += 1;
    if (entry.count > 60) {
      res.status(429).json({ error: "Rate limit exceeded" });
      return;
    }
    next();
  });
  const isDiagAuthorized = (req: Request): boolean => {
    const provided = req.headers.authorization;
    if (!provided) return false;
    const expected = Buffer.from(`Bearer ${resolvedDiagToken}`);
    const actual = Buffer.from(provided);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  };
  const requireDiagAuth = (req: Request, res: Response): boolean => {
    if (isDiagAuthorized(req)) return true;
    res.status(401).json({ error: "Unauthorized local diagnostics access" });
    return false;
  };

  diagApp.get("/local/diagnostics", async (req: Request, res: Response) => {
    if (!requireDiagAuth(req, res)) return;
    res.json(await buildDetailedHealth());
  });

  diagApp.post("/local/system/:action", express.json(), async (req: Request, res: Response) => {
    if (!requireDiagAuth(req, res)) return;
    const action = String(req.params.action);
    if (action !== "pause" && action !== "resume" && action !== "restart-gateway") {
      res.status(400).json({ error: "Action must be pause, resume, or restart-gateway" });
      return;
    }
    try {
      const cli = ctx.profiles.cliBridge;
      const result =
        action === "pause"
          ? await cli.pauseHermes()
          : action === "resume"
            ? await cli.resumeHermes()
            : await cli.restartGateway();
      const eventType = action === "restart-gateway" ? "system.gateway_restarted" : `system.${action}d`;
      const auditAction = action === "restart-gateway" ? "system.restart_gateway" : `system.${action}`;
      broadcastEvent({ type: eventType, payload: { actorOid: "local-macos-companion" } });
      deps.store.appendAuditEvent({
        correlationId: randomUUID(),
        actorOid: "local-macos-companion",
        tenantId: deps.config.allowedTenantId,
        action: auditAction,
        target: "hermes-gateway",
        outcome: "allowed",
        metadata: { surface: "macos-companion" },
      });
      res.json({ ok: true, output: result.stdout });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  diagApp.get("/local/approvals", (req: Request, res: Response) => {
    if (!requireDiagAuth(req, res)) return;
    res.json({ approvals: deps.store.listPendingApprovals() });
  });

  diagApp.post("/local/approvals/:id/decision", express.json(), async (req: Request, res: Response) => {
    if (!requireDiagAuth(req, res)) return;
    const parsed = ApprovalDecisionInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid approval decision" });
      return;
    }
    const approvalId = String(req.params.id);
    const existing = deps.store.getApprovalRequest(approvalId);
    const expectedPayloadHash = existing
      ? computeApprovalPayloadHash({
          runId: existing.runId,
          profileSlug: existing.profileSlug,
          actionType: existing.actionType,
          resourceTarget: existing.resourceTarget,
          summary: existing.summary,
        })
      : undefined;
    const decided = deps.store.decideApprovalAtomic({
      id: approvalId,
      nonce: parsed.data.nonce,
      decision: parsed.data.decision,
      decidedByOid: "local-macos-companion",
      reason: parsed.data.reason ?? "Decided via macOS companion",
      expectedPayloadHash,
      choice: parsed.data.choice,
    });
    if (!decided) {
      res.status(409).json({ error: "Approval already decided, expired, or invalid nonce" });
      return;
    }
    const forwarded = await forwardApprovalDecision(
      decided,
      parsed.data.decision,
      parsed.data.reason ?? "Decided via macOS companion",
    );
    deps.store.appendAuditEvent({
      correlationId: randomUUID(),
      actorOid: "local-macos-companion",
      tenantId: deps.config.allowedTenantId,
      projectId: decided.projectId,
      action: `approval.${parsed.data.decision}`,
      target: decided.resourceTarget,
      approvalId: decided.id,
      outcome: "allowed",
      metadata: { forwarded, surface: "macos-companion" },
    });
    broadcastEvent({
      type: "approval.decided",
      payload: { id: decided.id, approvalId: decided.id, status: decided.status, forwarded },
    });
    await updateApprovalCard(decided);
    const fresh = deps.store.getApprovalRequest(decided.id) ?? decided;
    if (!forwarded) {
      res.status(502).json({
        error: "Decision recorded, but forwarding to Hermes failed; automatic retry is in progress",
        code: "APPROVAL_FORWARD_PENDING",
        approval: fresh,
      });
      return;
    }
    res.json({ approval: fresh });
  });

  // Plugin callback ingress (loopback + diag token, same trust as the
  // diagnostics surface): the thin plugins/hermes365 bridge posts kanban
  // lifecycle and approval/human-input observations here so Teams surfaces
  // update without polling. Events are advisory hints only — the service
  // re-reads authoritative state via its normal hermes-client/CLI paths
  // and never trusts plugin-supplied payloads beyond bounded summary text.
  const hermesEventSchema = z.object({
    // Normalize on_* hook names (older plugin builds) to wire kinds.
    kind: z
      .string()
      .transform((v) => (v.startsWith("on_") ? v.slice(3) : v))
      .pipe(
        z.enum([
          "kanban_task_claimed",
          "kanban_task_completed",
          "kanban_task_blocked",
          "kanban_worker_spawned",
          "kanban_worker_exited",
          "kanban_worker_stale_claim",
          "kanban_task_updated",
          "kanban_dispatch_tick",
          "approval_requested",
          "human_input_requested",
        ]),
      ),
    profileSlug: z.string().max(128).optional(),
    boardSlug: z.string().max(128).optional(),
    taskId: z.string().max(128).optional(),
    summary: z.string().max(500).optional(),
  });

  diagApp.post("/local/hermes-events", express.json({ limit: "64kb" }), async (req: Request, res: Response) => {
    if (!requireDiagAuth(req, res)) return;
    const parsed = hermesEventSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid hermes event payload" });
      return;
    }
    const evt = parsed.data;
    deps.store.appendAuditEvent({
      correlationId: randomUUID(),
      actorOid: "hermes-plugin",
      tenantId: deps.config.allowedTenantId,
      action: `hermes_event.${evt.kind}`,
      target: evt.taskId ?? evt.boardSlug ?? evt.profileSlug ?? "hermes",
      outcome: "allowed",
      metadata: { profileSlug: evt.profileSlug ?? null, boardSlug: evt.boardSlug ?? null },
    });
    broadcastEvent({
      type: "hermes.event",
      payload: { kind: evt.kind, profileSlug: evt.profileSlug, boardSlug: evt.boardSlug, taskId: evt.taskId },
    });
    if (evt.kind.startsWith("kanban_")) {
      broadcastEvent({
        type: "kanban.updated",
        payload: { boardSlug: evt.boardSlug, taskId: evt.taskId, kind: evt.kind, external: true },
      });
    }
    res.status(202).json({ ok: true, kind: evt.kind });
  });

  return { diagApp, localDiagToken: resolvedDiagToken };
}
