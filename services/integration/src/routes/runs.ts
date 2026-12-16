import type { Express, Response } from "express";
import { randomUUID } from "node:crypto";
import {
  ApprovalDecisionInputSchema,
  ClarifyRunBodySchema,
  CreateRunInputSchema,
  SteerRunBodySchema,
  StopRunBodySchema,
} from "@hermes365/contracts";
import { computeApprovalPayloadHash, generateApprovalNonce, sanitizeForTeams } from "@hermes365/auth";
import { handleError, type ApiContext, type AuthenticatedRequest } from "./context.js";

const RUN_EVENT_TEXT_FIELDS = [
  "text",
  "outputText",
  "error",
  "message",
  "question",
  "summary",
  "resourceTarget",
  "command",
  "description",
] as const;

/** Redacts secret-shaped content from every text-bearing run-event field before SSE egress. */
function sanitizeRunEvent<T extends { type: string }>(evt: T): T {
  const out: Record<string, unknown> = { ...(evt as unknown as Record<string, unknown>) };
  for (const field of RUN_EVENT_TEXT_FIELDS) {
    const value = out[field];
    if (typeof value === "string") out[field] = sanitizeForTeams(value);
  }
  return out as T;
}

export function registerRunsRoutes(app: Express, ctx: ApiContext): void {
  const {
    deps,
    auditMutation,
    events: { broadcastEvent, sseClients, sseByOid },
    approvals: { forwardApprovalDecision, updateApprovalCard },
    profiles: { getProfiles },
    auth: { oidOf, tenantOf, requireEntraAuth, requireOwner, requireCollaborator },
  } = ctx;

  app.post("/api/v1/runs", requireEntraAuth, requireCollaborator, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = CreateRunInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid run request", details: parsed.error.flatten() });
      return;
    }
    const input = parsed.data;
    const profiles = getProfiles();
    if (!profiles.some((p) => p.slug === input.profileSlug)) {
      res.status(404).json({ error: `Unknown Hermes profile: ${input.profileSlug}` });
      return;
    }
    // Atomic slot reservation (synchronous) closes the check-then-create TOCTOU.
    const slot = deps.store.tryReserveRunSlot(
      { profileSlug: input.profileSlug, projectId: input.projectId ?? null },
      deps.config.maxConcurrentRuns,
    );
    if (!slot) {
      res.status(429).json({ error: "Maximum concurrent runs limit reached" });
      return;
    }

    try {
      const run = await deps.hermesClient.createRun({
        ...input,
        correlationId: input.correlationId ?? req.correlationId,
        idempotencyKey: input.idempotencyKey ?? req.correlationId,
      });
      deps.store.confirmRunSlot(slot, run.runId);

      deps.store.appendAuditEvent({
        correlationId: req.correlationId ?? randomUUID(),
        actorOid: oidOf(req),
        tenantId: tenantOf(req),
        projectId: input.projectId ?? null,
        action: "run.create",
        target: input.profileSlug,
        outcome: "allowed",
        metadata: { runId: run.runId },
      });

      res.status(202).json(run);
    } catch (err) {
      deps.store.releaseRunSlot(slot);
      handleError(err, res, req.correlationId);
    }
  });

  // Per-user cap on pinned run-event streams: each stream holds an upstream
  // Hermes SSE connection, so mirror the /events bus cap (3 per OID).
  const runStreamsByOid = new Map<string, Set<Response>>();
  const MAX_RUN_STREAMS_PER_OID = 3;

  // Gateway SSE resume cursors (per run): the last seq forwarded to a
  // client is replayed via Last-Event-ID on reconnect so a dropped socket
  // does not restart the run stream from the 1000-event backlog head.
  // Entries are evicted on terminal events and capped by run churn.
  const lastSeqByRun = new Map<string, number>();
  const MAX_TRACKED_RUN_SEQS = 512;

  app.get("/api/v1/runs/:runId/events", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const profile = typeof req.query.profile === "string" ? req.query.profile : "";
    if (!profile || !/^[a-zA-Z0-9._-]+$/.test(profile)) {
      res.status(400).json({ error: "Valid query parameter ?profile=<slug> is required" });
      return;
    }

    const oid = oidOf(req);
    const mine = runStreamsByOid.get(oid) ?? new Set<Response>();
    if (mine.size >= MAX_RUN_STREAMS_PER_OID) {
      res.status(429).json({ error: "Too many run event streams for this user" });
      return;
    }
    mine.add(res);
    runStreamsByOid.set(oid, mine);
    const releaseRunStream = () => {
      mine.delete(res);
      if (mine.size === 0) runStreamsByOid.delete(oid);
    };

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Connection", "keep-alive");

    const controller = new AbortController();
    req.on("close", () => {
      controller.abort();
      releaseRunStream();
    });
    // Bound the stream lifetime (audit REL-1): a wedged gateway holding the
    // SSE open must not pin one of the 3 per-user slots forever. Mirrors the
    // /events bus lifetime pattern; expiry ends the stream cleanly and the
    // client reconnect/resume flows take over.
    let lifetimeExpired = false;
    const maxLifetimeMs = deps.config.runStreamMaxLifetimeMs ?? 30 * 60_000;
    const lifetimeTimer = setTimeout(() => {
      lifetimeExpired = true;
      controller.abort();
    }, maxLifetimeMs);
    lifetimeTimer.unref?.();

    try {
      for await (const evt of deps.hermesClient.streamRunEvents(profile, String(req.params.runId), controller.signal, {
        lastSeq: lastSeqByRun.get(String(req.params.runId)),
      })) {
        if (evt.seq !== undefined) {
          if (lastSeqByRun.size >= MAX_TRACKED_RUN_SEQS && !lastSeqByRun.has(String(req.params.runId))) {
            const oldest = lastSeqByRun.keys().next().value;
            if (oldest !== undefined) lastSeqByRun.delete(oldest);
          }
          lastSeqByRun.set(String(req.params.runId), evt.seq);
        }
        const sanitized = sanitizeRunEvent(evt);
        if (evt.type === "approval_required") {
          // Mirror the approval into the local store so it is decidable via
          // POST /approvals/:id/decide (nonce + payload-hash bound). Without
          // a local row the run wedges forever and leaks its concurrency slot
          // — the decide endpoint can never succeed for a bare Hermes id.
          // createApprovalRequest is collision-safe (re-emitted ids return
          // the existing row), so no retry branch is needed here.
          const approval = deps.store.createApprovalRequest({
            id: evt.approvalId || undefined,
            runId: String(req.params.runId),
            profileSlug: profile,
            actionType: evt.actionType,
            summary: evt.summary,
            resourceTarget: evt.resourceTarget,
            riskLevel: evt.riskLevel,
            payloadHash: computeApprovalPayloadHash({
              runId: String(req.params.runId),
              profileSlug: profile,
              actionType: evt.actionType,
              resourceTarget: evt.resourceTarget,
              summary: evt.summary,
            }),
            nonce: generateApprovalNonce(),
            requestedBy: profile,
            ttlSeconds: deps.config.approvalTtlSeconds,
            gatewayRequestId: evt.requestId ?? (evt.approvalId || null),
            gatewayChoices: evt.choices ?? [],
            executionGeneration: evt.executionGeneration ?? null,
            command: evt.command ?? null,
            description: evt.description ?? null,
          });
          // Surface on the global bus too, so connected tabs can fire the
          // Teams activity ping (de-duped per approval id).
          broadcastEvent({
            type: "approval.created",
            payload: { approvalId: approval.id, profileSlug: profile },
          });
        }
        if (evt.type === "completed" || evt.type === "failed" || evt.type === "cancelled") {
          deps.store.removeActiveRun(String(req.params.runId));
          lastSeqByRun.delete(String(req.params.runId));
        }
        const canContinue = res.write(`event: ${sanitized.type}\ndata: ${JSON.stringify(sanitized)}\n\n`);
        if (!canContinue) {
          // Client backpressure: pause pulling from Hermes until the socket
          // drains (bounded wait so a dead client cannot pin the loop).
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 10_000);
            timer.unref?.();
            res.once("drain", () => {
              clearTimeout(timer);
              resolve();
            });
          });
          if (res.writableEnded || controller.signal.aborted) break;
        }
      }
      res.end();
    } catch (err) {
      if (lifetimeExpired) {
        // Lifetime bound reached: emit an explicit expiry event (audit
        // REL-1) so clients can tell the user the run continues upstream
        // instead of silently freezing on partial output.
        if (!res.writableEnded) {
          res.write(
            `event: stream_expired\ndata: ${JSON.stringify({ type: "stream_expired", runId: req.params.runId, error: "Live stream reached its time limit; the run continues in Hermes — reopen this conversation to see the outcome.", timestamp: new Date().toISOString() })}\n\n`,
          );
          res.end();
        }
      } else if (!res.headersSent) {
        handleError(err, res, req.correlationId);
      } else {
        res.write(
          `event: failed\ndata: ${JSON.stringify({ type: "failed", runId: req.params.runId, error: sanitizeForTeams(err instanceof Error ? err.message : "Stream error") })}\n\n`,
        );
        res.end();
      }
    } finally {
      clearTimeout(lifetimeTimer);
      releaseRunStream();
    }
  });

  app.get("/api/v1/approvals", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
    const approvals = deps.store.listPendingApprovals(projectId);
    // Only owners may decide; never disclose single-use nonces to other roles.
    const visible = req.principal?.role === "owner" ? approvals : approvals.map((a) => ({ ...a, nonce: "" }));
    res.json({ approvals: visible });
  });

  app.post(
    "/api/v1/approvals/:id/decide",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = ApprovalDecisionInputSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid approval decision", details: parsed.error.flatten() });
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
      const updated = deps.store.decideApprovalAtomic({
        id: approvalId,
        nonce: parsed.data.nonce,
        decision: parsed.data.decision,
        decidedByOid: oidOf(req),
        reason: parsed.data.reason,
        expectedPayloadHash,
        choice: parsed.data.choice,
      });

      if (!updated) {
        deps.store.appendAuditEvent({
          correlationId: req.correlationId ?? randomUUID(),
          actorOid: oidOf(req),
          tenantId: tenantOf(req),
          action: "approval.decide",
          target: approvalId,
          approvalId,
          outcome: "denied",
          metadata: { reason: "invalid_nonce_or_already_decided" },
        });
        res.status(409).json({ error: "Approval already decided, expired, or invalid nonce" });
        return;
      }

      const forwarded = await forwardApprovalDecision(updated, parsed.data.decision, parsed.data.reason);

      deps.store.appendAuditEvent({
        correlationId: req.correlationId ?? randomUUID(),
        actorOid: oidOf(req),
        tenantId: tenantOf(req),
        projectId: updated.projectId,
        action: `approval.${parsed.data.decision}`,
        target: updated.resourceTarget,
        approvalId: updated.id,
        outcome: "allowed",
        metadata: { forwarded },
      });

      broadcastEvent({
        type: "approval.decided",
        payload: { approvalId: updated.id, status: updated.status, forwarded },
      });

      // Update the original Teams Adaptive Card in-place if it was sent to Teams
      await updateApprovalCard(updated);

      if (!forwarded) {
        res.status(502).json({
          error: "Decision recorded, but forwarding to Hermes failed; automatic retry is in progress",
          code: "APPROVAL_FORWARD_PENDING",
          approval: deps.store.getApprovalRequest(updated.id) ?? updated,
        });
        return;
      }

      res.json(updated);
    },
  );

  // Owner requeue for dead-lettered approval forwards (audit REL-3): after a
  // long gateway outage the outbox exhausts its attempts and dead-letters;
  // this resets the budget and attempts one immediate forward. Audited.
  app.post(
    "/api/v1/approvals/:id/requeue",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const approvalId = String(req.params.id);
      const existing = deps.store.getApprovalRequest(approvalId);
      if (!existing) {
        res.status(404).json({ error: "Approval not found" });
        return;
      }
      if (existing.forwardingStatus !== "dead") {
        res.status(409).json({
          error: `Approval forwarding is not dead-lettered (status: ${existing.forwardingStatus})`,
          forwardingStatus: existing.forwardingStatus,
        });
        return;
      }
      const requeued = deps.store.requeueDeadLetteredApproval(approvalId);
      if (!requeued) {
        res.status(409).json({ error: "Approval forwarding state changed; requeue aborted" });
        return;
      }
      const decision = requeued.status === "approved" ? "approved" : "denied";
      const forwarded = await forwardApprovalDecision(requeued, decision, requeued.decisionReason ?? undefined);
      deps.store.appendAuditEvent({
        correlationId: req.correlationId ?? randomUUID(),
        actorOid: oidOf(req),
        tenantId: tenantOf(req),
        projectId: requeued.projectId,
        action: "approval.forward_requeue",
        target: requeued.resourceTarget,
        approvalId: requeued.id,
        outcome: forwarded ? "allowed" : "error",
        metadata: { forwarded, attemptsBefore: existing.forwardAttempts },
      });
      if (forwarded) await updateApprovalCard(requeued);
      res.json({
        ok: true,
        forwarded,
        approval: deps.store.getApprovalRequest(requeued.id) ?? requeued,
      });
    },
  );

  // Real-time cross-surface event stream for open Teams Tabs / Web SPA
  app.get("/api/v1/events", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const oid = oidOf(req);
    const existing = sseByOid.get(oid) ?? new Set<Response>();
    if (existing.size >= 3) {
      res.status(429).json({ error: "Too many event streams for this user" });
      return;
    }
    existing.add(res);
    sseByOid.set(oid, existing);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Connection", "keep-alive");
    res.write(`event: connected\ndata: ${JSON.stringify({ timestamp: new Date().toISOString() })}\n\n`);
    sseClients.add(res);
    const lifetime = setTimeout(
      () => {
        try {
          res.end();
        } catch {
          /* already closed */
        }
      },
      60 * 60 * 1000,
    );
    lifetime.unref?.();
    const heartbeat = setInterval(() => {
      try {
        // Skip heartbeats for a backed-up socket; broadcastEvent ends the
        // client outright if buffering stays beyond the threshold.
        if (res.writableLength <= 1_000_000) res.write(`: heartbeat ${Date.now()}\n\n`);
      } catch {
        clearInterval(heartbeat);
      }
    }, 25_000);
    heartbeat.unref?.();
    req.on("close", () => {
      clearInterval(heartbeat);
      clearTimeout(lifetime);
      sseClients.delete(res);
      const set = sseByOid.get(oid);
      if (set) {
        set.delete(res);
        if (set.size === 0) sseByOid.delete(oid);
      }
    });
  });

  app.get("/api/v1/runs/active", requireEntraAuth, (_req: AuthenticatedRequest, res: Response) => {
    // Pending rows are in-flight slot reservations with synthetic ids.
    // health/metrics already exclude them; this route must too.
    res.json({ runs: deps.store.listActiveRuns().filter((r) => r.status !== "pending") });
  });

  app.get("/api/v1/runs/:runId", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const profile =
      typeof req.query.profile === "string" && req.query.profile
        ? req.query.profile
        : deps.config.defaultChiefOfStaffSlug;
    try {
      res.json(await deps.hermesClient.getRun(profile, String(req.params.runId)));
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.post(
    "/api/v1/runs/:runId/steer",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = SteerRunBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid steer payload", details: parsed.error.flatten() });
        return;
      }
      if (!getProfiles().some((p) => p.slug === parsed.data.profileSlug)) {
        res.status(404).json({ error: `Unknown Hermes profile: ${parsed.data.profileSlug}` });
        return;
      }
      try {
        await deps.hermesClient.steerRun(parsed.data.profileSlug, String(req.params.runId), parsed.data.message);
        auditMutation(req, "run.steer", String(req.params.runId));
        res.json({ ok: true });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/runs/:runId/stop",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = StopRunBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid stop payload" });
        return;
      }
      if (!getProfiles().some((p) => p.slug === parsed.data.profileSlug)) {
        res.status(404).json({ error: `Unknown Hermes profile: ${parsed.data.profileSlug}` });
        return;
      }
      try {
        await deps.hermesClient.stopRun(parsed.data.profileSlug, String(req.params.runId));
        auditMutation(req, "run.stop", String(req.params.runId));
        res.json({ ok: true });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/runs/:runId/clarify",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = ClarifyRunBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid clarify payload" });
        return;
      }
      if (!getProfiles().some((p) => p.slug === parsed.data.profileSlug)) {
        res.status(404).json({ error: `Unknown Hermes profile: ${parsed.data.profileSlug}` });
        return;
      }
      try {
        await deps.hermesClient.submitClarification(
          parsed.data.profileSlug,
          String(req.params.runId),
          parsed.data.answer,
          {
            requestId: parsed.data.requestId,
            executionGeneration: parsed.data.executionGeneration,
          },
        );
        auditMutation(req, "run.clarify", String(req.params.runId));
        res.json({ ok: true });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );
}
