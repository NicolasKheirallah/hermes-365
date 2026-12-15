import type { Express, NextFunction, Response } from "express";
import { randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  fsyncSync,
  openSync,
  closeSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { basename, dirname, resolve } from "node:path";
import {
  CreateJobBodySchema,
  RestoreBackupBodySchema,
  UpdateJobBodySchema,
  UpsertPrincipalBodySchema,
} from "@hermes365/contracts";
import { handleError, readPersistedTokenUsage, type ApiContext, type AuthenticatedRequest } from "./context.js";

import { pruneBackups } from "../backup-prune.js";
import { computeSystemAlerts, readBackupStats } from "../system-alerts.js";

/** Best-effort fsync: Windows commonly refuses it on read-only/dir handles. */
function fsyncBestEffort(path: string): void {
  try {
    const fd = openSync(path, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    /* best effort */
  }
}

export function registerSystemRoutes(app: Express, ctx: ApiContext): void {
  const {
    deps,
    auditMutation,
    events: { broadcastEvent },
    auth: { oidOf, tenantOf, requireEntraAuth, requireOwner },
    profiles: { cliBridge },
  } = ctx;

  // Global Hermes emergency stop (pause/resume)
  app.post(
    "/api/v1/system/:action",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const action = String(req.params.action);
      // Specific routes registered later (e.g. /system/backup, /system/restore) must not be shadowed.
      if (action === "backup" || action === "restore") {
        next();
        return;
      }
      if (action !== "pause" && action !== "resume") {
        res.status(400).json({ error: "Action must be pause or resume" });
        return;
      }
      try {
        const result = action === "pause" ? await cliBridge.pauseHermes() : await cliBridge.resumeHermes();
        broadcastEvent({ type: `system.${action}d`, payload: { actorOid: oidOf(req) } });
        deps.store.appendAuditEvent({
          correlationId: req.correlationId ?? randomUUID(),
          actorOid: oidOf(req),
          tenantId: tenantOf(req),
          action: `system.${action}`,
          target: "hermes-gateway",
          outcome: "allowed",
        });
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get("/api/v1/jobs", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const profile =
      typeof req.query.profile === "string" && req.query.profile
        ? req.query.profile
        : deps.config.defaultChiefOfStaffSlug;
    try {
      const jobs = await deps.hermesClient.listJobs(profile);
      res.json({ profile, jobs });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.get("/api/v1/jobs/:jobId", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const profile =
      typeof req.query.profile === "string" && req.query.profile
        ? req.query.profile
        : deps.config.defaultChiefOfStaffSlug;
    try {
      res.json(await deps.hermesClient.getJob(profile, String(req.params.jobId)));
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.post(
    "/api/v1/jobs/:jobId/:action",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const action = String(req.params.action);
      if (action !== "pause" && action !== "resume" && action !== "run") {
        res.status(400).json({ error: "Action must be pause, resume, or run" });
        return;
      }
      if (typeof req.body?.profileSlug === "string" && !/^[a-zA-Z0-9._-]+$/.test(req.body.profileSlug)) {
        res.status(400).json({ error: "Invalid profileSlug" });
        return;
      }
      const profile =
        typeof req.body?.profileSlug === "string" ? req.body.profileSlug : deps.config.defaultChiefOfStaffSlug;
      if (action === "run" && deps.store.listActiveRuns().length >= deps.config.maxConcurrentRuns) {
        res.status(429).json({ error: "Maximum concurrent runs limit reached" });
        return;
      }
      try {
        await deps.hermesClient.controlJob(profile, String(req.params.jobId), action);
        auditMutation(req, `job.${action}`, String(req.params.jobId));
        res.json({ ok: true });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // Jobs full CRUD + control
  app.post("/api/v1/jobs", requireEntraAuth, requireOwner, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = CreateJobBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid job payload", details: parsed.error.flatten() });
      return;
    }
    const profileSlug = parsed.data.profileSlug ?? deps.config.defaultChiefOfStaffSlug;
    try {
      const created = await deps.hermesClient.createJob(profileSlug, {
        name: parsed.data.name,
        schedule: parsed.data.schedule,
        prompt: parsed.data.prompt,
      });
      auditMutation(req, "job.create", parsed.data.name);
      res.status(201).json(created);
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.patch("/api/v1/jobs/:jobId", requireEntraAuth, requireOwner, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = UpdateJobBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid job update payload", details: parsed.error.flatten() });
      return;
    }
    const profileSlug = parsed.data.profileSlug ?? deps.config.defaultChiefOfStaffSlug;
    const { profileSlug: _routingOnly, ...patch } = parsed.data;
    try {
      const updated = await deps.hermesClient.updateJob(profileSlug, String(req.params.jobId), patch);
      auditMutation(req, "job.update", String(req.params.jobId));
      res.json(updated);
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.delete(
    "/api/v1/jobs/:jobId",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const profile =
        typeof req.query.profile === "string" && req.query.profile
          ? req.query.profile
          : deps.config.defaultChiefOfStaffSlug;
      try {
        await deps.hermesClient.deleteJob(profile, String(req.params.jobId));
        auditMutation(req, "job.delete", String(req.params.jobId));
        res.json({ ok: true });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // Cron execution visibility (CLI-bridged): scheduler status, durable run
  // history, failure incidents, doctor. Human-readable stdout passthrough —
  // the CLI exposes no JSON mode for these surfaces.
  app.get("/api/v1/cron/status", requireEntraAuth, async (_req: AuthenticatedRequest, res: Response) => {
    try {
      res.json(await cliBridge.cronStatus());
    } catch (err) {
      handleError(err, res, _req.correlationId);
    }
  });

  app.get("/api/v1/cron/runs", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const jobId = typeof req.query.jobId === "string" && req.query.jobId ? req.query.jobId : undefined;
    if (jobId && !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(jobId)) {
      res.status(400).json({ error: "Invalid jobId" });
      return;
    }
    const limitRaw = Number(req.query.limit ?? 50);
    try {
      res.json(await cliBridge.cronRuns({ jobId, limit: Number.isFinite(limitRaw) ? limitRaw : 50 }));
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.get("/api/v1/cron/incidents", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const state = typeof req.query.state === "string" && req.query.state ? req.query.state : undefined;
    if (state && !["detected", "alerted", "resolved", "closed"].includes(state)) {
      res.status(400).json({ error: "Invalid state; expected detected|alerted|resolved|closed" });
      return;
    }
    try {
      res.json(await cliBridge.cronIncidents(state));
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.get("/api/v1/cron/doctor", requireEntraAuth, async (_req: AuthenticatedRequest, res: Response) => {
    try {
      res.json(await cliBridge.cronDoctor());
    } catch (err) {
      handleError(err, res, _req.correlationId);
    }
  });

  // Operations: On-demand SQLite hot backup & RBAC Principals
  app.post(
    "/api/v1/system/backup",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const dest = resolve(deps.config.dbPath, `../backups/hermes365-${stamp}.db`);
        await deps.store.backupTo(dest);
        pruneBackups(resolve(deps.config.dbPath, "../backups"), 14);
        deps.store.appendAuditEvent({
          correlationId: req.correlationId ?? randomUUID(),
          actorOid: oidOf(req),
          tenantId: tenantOf(req),
          action: "system.backup",
          target: basename(dest),
          outcome: "allowed",
        });
        res.status(201).json({ ok: true, backupPath: basename(dest), backupFile: basename(dest) });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get("/api/v1/system/backups", requireEntraAuth, requireOwner, (_req: AuthenticatedRequest, res: Response) => {
    try {
      const backupsDir = resolve(deps.config.dbPath, "../backups");
      const files = existsSync(backupsDir)
        ? readdirSync(backupsDir)
            .filter((f) => f.startsWith("hermes365-") && f.endsWith(".db"))
            .map((f) => {
              const st = statSync(resolve(backupsDir, f));
              return { file: f, bytes: st.size, modifiedAt: st.mtime.toISOString() };
            })
            .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
        : [];
      res.json({ backups: files });
    } catch (err) {
      handleError(err, res, _req.correlationId);
    }
  });

  app.get("/api/v1/system/metrics", requireEntraAuth, requireOwner, (_req: AuthenticatedRequest, res: Response) => {
    const checkedAt = new Date().toISOString();
    const persistedUsage = readPersistedTokenUsage(deps.store);
    const tokenUsage: Record<string, unknown> = persistedUsage
      ? {
          ...persistedUsage,
          // Partial (corrupt-reset) totals never claim "measured" (TEST-10).
          provenance: persistedUsage.partial ? "unavailable" : "measured",
          ...(persistedUsage.partial
            ? {
                note: "Token totals are partial: persisted totals blob was corrupt and reset; counts cover runs since the reset.",
              }
            : {}),
        }
      : { runsObserved: 0, provenance: "unavailable", observedAt: checkedAt };
    const { backupCount, scheduledBackupCount, preRestoreSnapshotCount, newestScheduledBackupMs } = readBackupStats(
      deps.config.dbPath,
    );
    const deadLetteredApprovals = deps.store.countDeadLetteredApprovals();
    const unhandledRejections = deps.getUnhandledRejectionCount?.() ?? 0;
    const watcherState = deps.getKanbanWatcherState?.() ?? null;
    const alerts = computeSystemAlerts({
      dbIntegrityOk: ctx.health.dbIntegrity.ok,
      scheduledBackupCount,
      newestScheduledBackupMs,
      deadLetteredApprovals,
      watcherFailingBoards: watcherState?.failingBoards ?? null,
      unhandledRejections,
    });
    res.json({
      checkedAt,
      // AGENTS.md #6: every telemetry section is tagged. The counters below
      // are direct synchronous reads at checkedAt ("measured"); tokenUsage
      // carries its own provenance (measured vs unavailable) inline.
      telemetry: {
        provenance: "measured" as const,
        observedAt: checkedAt,
        unavailableSections: [...(persistedUsage ? [] : ["tokenUsage"]), ...(watcherState ? [] : ["kanbanWatches"])],
      },
      uptimeMs: Math.round(process.uptime() * 1000),
      activeRuns: deps.store.listActiveRuns().filter((r) => r.status !== "pending").length,
      pendingApprovals: deps.store.listPendingApprovals().length,
      pendingDeliveryIntents: deps.store.listSuspendedDeliveryIntents().length,
      dbIntegrity: ctx.health.dbIntegrity,
      tokenUsage,
      backupCount,
      scheduledBackupCount,
      preRestoreSnapshotCount,
      deadLetteredApprovals,
      alerts,
      tokenUsageRecent: deps.store.recentTokenUsageRuns(20),
      unhandledRejections,
      kanbanWatchesAlive: watcherState?.aliveWatches ?? null,
      kanbanWatcherFailingBoards: watcherState?.failingBoards ?? [],
    });
  });

  // Filtered per-run token-usage ledger query (owner). Same rows behind the
  // recorder aggregates; this endpoint never feeds them.
  app.get("/api/v1/system/token-usage", requireEntraAuth, requireOwner, (req: AuthenticatedRequest, res: Response) => {
    const projectId = typeof req.query.projectId === "string" && req.query.projectId ? req.query.projectId : undefined;
    const profileSlug =
      typeof req.query.profileSlug === "string" && req.query.profileSlug ? req.query.profileSlug : undefined;
    const sinceRaw = typeof req.query.since === "string" && req.query.since ? req.query.since : undefined;
    let sinceIso: string | undefined;
    if (sinceRaw) {
      const parsed = new Date(sinceRaw);
      if (Number.isNaN(parsed.getTime())) {
        res.status(400).json({ error: "Invalid since; expected an ISO-8601 timestamp" });
        return;
      }
      sinceIso = parsed.toISOString();
    }
    const limit = Number(req.query.limit ?? 100);
    const runs = deps.store.queryTokenUsageRuns({
      projectId,
      profileSlug,
      sinceIso,
      limit: Number.isFinite(limit) ? limit : 100,
    });
    res.json({ runs, count: runs.length });
  });

  app.post(
    "/api/v1/system/restore",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = RestoreBackupBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid restore payload", details: parsed.error.flatten() });
        return;
      }
      if (!parsed.data.confirmed) {
        res.status(428).json({
          error: "Explicit confirmation is required before staging a database restore.",
          code: "CONFIRMATION_REQUIRED",
        });
        return;
      }
      const backupFile = basename(parsed.data.backupFile);
      if (
        backupFile !== parsed.data.backupFile ||
        !backupFile.startsWith("hermes365-") ||
        !backupFile.endsWith(".db")
      ) {
        res.status(400).json({ error: "backupFile must be a hermes365-*.db backup file name" });
        return;
      }
      const source = resolve(deps.config.dbPath, "../backups", backupFile);
      if (!existsSync(source)) {
        res.status(404).json({ error: "Backup file not found" });
        return;
      }
      const probe = deps.store.probeDatabaseFile(source);
      if (probe.unreadable) {
        res.status(400).json({
          error: `Backup is not a readable SQLite database: ${probe.unreadable}`,
        });
        return;
      }
      if (!probe.healthy) {
        res.status(400).json({ error: "Backup failed integrity check; refusing to stage it" });
        return;
      }
      const stagedPath = `${deps.config.dbPath}.restore-pending`;
      if (existsSync(stagedPath)) {
        res.status(409).json({
          error:
            "A staged restore is already pending; restart the service to apply it (or remove the pending file) before staging another.",
          code: "RESTORE_ALREADY_PENDING",
        });
        return;
      }
      // Stage atomically (audit REL-2/REL-5): copy to a unique temp sibling,
      // fsync file + parent dir, then rename — a crash mid-copy must never
      // leave a truncated file at the pending path that startup would apply
      // or silently discard.
      const stagingTemp = `${stagedPath}.tmp-${randomUUID()}`;
      try {
        // Create owner-only from the start (no world-readable copy window),
        // then copy over it: copyFileSync truncates in place, keeping mode.
        const createFd = openSync(stagingTemp, "wx", 0o600);
        closeSync(createFd);
        copyFileSync(source, stagingTemp);
        fsyncBestEffort(stagingTemp);
        renameSync(stagingTemp, stagedPath);
        fsyncBestEffort(dirname(stagedPath));
        deps.store.appendAuditEvent({
          correlationId: req.correlationId ?? randomUUID(),
          actorOid: oidOf(req),
          tenantId: tenantOf(req),
          action: "system.restore_staged",
          target: backupFile,
          outcome: "allowed",
        });
        res.json({
          ok: true,
          staged: true,
          restartRequired: true,
          message:
            "Restore staged. Restart the integration service to apply it (the staged file is integrity-verified at startup before swapping).",
        });
      } catch (err) {
        rmSync(stagingTemp, { force: true });
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get("/api/v1/principals", requireEntraAuth, requireOwner, (_req: AuthenticatedRequest, res: Response) => {
    res.json({ principals: deps.store.listPrincipals() });
  });

  app.post("/api/v1/principals", requireEntraAuth, requireOwner, (req: AuthenticatedRequest, res: Response) => {
    const parsed = UpsertPrincipalBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid principal payload" });
      return;
    }
    deps.store.upsertPrincipal({
      ...parsed.data,
      tenantId: tenantOf(req),
    });
    auditMutation(req, "principal.upsert", parsed.data.entraOid);
    res.status(201).json({ ok: true });
  });

  app.delete("/api/v1/principals/:oid", requireEntraAuth, requireOwner, (req: AuthenticatedRequest, res: Response) => {
    const deleted = deps.store.deletePrincipal(String(req.params.oid));
    if (deleted) auditMutation(req, "principal.delete", String(req.params.oid));
    res.status(deleted ? 200 : 404).json({ ok: deleted });
  });

  app.get("/api/v1/audit", requireEntraAuth, requireOwner, (req: AuthenticatedRequest, res: Response) => {
    const limit = Number(req.query.limit ?? 100);
    const offset = Number(req.query.offset ?? 0);
    // Server-side filters (audit PROD-2): filtering must happen before
    // pagination, not over the already-loaded page in the browser.
    const outcomeRaw = typeof req.query.outcome === "string" ? req.query.outcome : undefined;
    const sinceRaw = typeof req.query.since === "string" ? req.query.since : undefined;
    const filters = {
      action: typeof req.query.action === "string" && req.query.action ? req.query.action : undefined,
      outcome: outcomeRaw === "allowed" || outcomeRaw === "denied" || outcomeRaw === "error" ? outcomeRaw : undefined,
      actorOid: typeof req.query.actorOid === "string" && req.query.actorOid ? req.query.actorOid : undefined,
      sinceIso: sinceRaw && !Number.isNaN(Date.parse(sinceRaw)) ? new Date(sinceRaw).toISOString() : undefined,
    };
    const events = deps.store.listAuditEvents(
      Number.isFinite(limit) ? limit : 100,
      Number.isFinite(offset) ? offset : 0,
      filters,
    );
    const total = deps.store.countAuditEvents(filters);
    if (req.query.format === "csv") {
      // Neutralise spreadsheet formula injection (audit SEC-4): cells whose
      // first non-space char is one of = + - @ (or tab/CR) get a leading '.
      const escapeCsv = (v: unknown) => {
        const s = String(v ?? "");
        // First non-whitespace char (incl. VT/FF/NBSP/BOM) is a formula trigger?
        let i = 0;
        while (i < s.length) {
          const code = s.charCodeAt(i);
          if (
            code === 32 ||
            code === 9 ||
            code === 10 ||
            code === 13 ||
            code === 11 ||
            code === 12 ||
            code === 160 ||
            code === 65279
          )
            i++;
          else break;
        }
        const first = s.charAt(i);
        const neutralised = first === "=" || first === "+" || first === "-" || first === "@" ? `'${s}` : s;
        return `"${neutralised.replace(/"/g, '""')}"`;
      };
      const lines = [
        "id,correlationId,actorOid,tenantId,projectId,action,target,approvalId,outcome,createdAt,metadata",
        ...events.map((e) =>
          [
            e.id,
            e.correlationId,
            e.actorOid,
            e.tenantId,
            e.projectId ?? "",
            e.action,
            e.target,
            e.approvalId ?? "",
            e.outcome,
            e.createdAt,
            JSON.stringify(e.metadata),
          ]
            .map(escapeCsv)
            .join(","),
        ),
      ];
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="hermes365-audit.csv"');
      res.send(lines.join("\n"));
      return;
    }
    res.json({ events, total });
  });

  // Test proactive Teams delivery from Diagnostics
  app.post(
    "/api/v1/teams/test-proactive",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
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
          actorOid: oidOf(req),
          tenantId: tenantOf(req),
          action: "teams.proactive.test",
          target: mapping.conversationId,
          outcome: "allowed",
        });
        res.json({ ok: true, conversationId: mapping.conversationId });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );
}
