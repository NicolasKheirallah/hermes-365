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
  ApprovalsTestBodySchema,
  CreateJobBodySchema,
  CreateProfileBodySchema,
  CronCancelBodySchema,
  CronIncidentAckBodySchema,
  CronNotepadBodySchema,
  RestoreBackupBodySchema,
  SetProfileDescriptionBodySchema,
  UpdateJobBodySchema,
  UpsertPrincipalBodySchema,
} from "@hermes365/contracts";
import { handleError, readPersistedTokenUsage, type ApiContext, type AuthenticatedRequest } from "./context.js";

import { pruneBackups } from "../backup-prune.js";
import { getRecentLogs, type LogLevel } from "../logger.js";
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
      // Specific routes registered later (e.g. /system/backup, /system/restore, /system/restart, /system/restart-gateway) must not be shadowed.
      if (action === "backup" || action === "restore" || action === "restart" || action === "restart-gateway") {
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
      const jobs = await deps.hermesClient.listJobs(profile, {
        includeDisabled: req.query.includeDisabled === "true",
      });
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
      const runPrompt =
        action === "run" && typeof req.body?.prompt === "string" && req.body.prompt.trim()
          ? req.body.prompt.slice(0, 5000)
          : undefined;
      try {
        await deps.hermesClient.controlJob(profile, String(req.params.jobId), action, { prompt: runPrompt });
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
        deliver: parsed.data.deliver,
        skills: parsed.data.skills,
        repeat: parsed.data.repeat,
        paused: parsed.data.paused,
        pausedReason: parsed.data.pausedReason,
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

  app.get("/api/v1/cron/list", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      res.json(await cliBridge.cronList({ all: req.query.all === "true" }));
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  // Stop a job's live run without touching its schedule (CLI-only surface;
  // the HTTP jobs API has no cancel verb).
  app.post(
    "/api/v1/cron/jobs/:jobId/cancel",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = CronCancelBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid cancel payload" });
        return;
      }
      try {
        const result = await cliBridge.cronCancel(String(req.params.jobId), { reason: parsed.data.reason });
        auditMutation(req, "cron.cancel", String(req.params.jobId));
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/cron/incidents/:incidentId/ack",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = CronIncidentAckBodySchema.safeParse({ incidentId: String(req.params.incidentId) });
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid incident id" });
        return;
      }
      try {
        const result = await cliBridge.cronAcknowledgeIncident(parsed.data.incidentId ?? String(req.params.incidentId));
        auditMutation(req, "cron.incident_ack", String(req.params.incidentId));
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get("/api/v1/cron/jobs/:jobId/notepad", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const action = req.query.action === "get" ? "get" : "list";
    const key = typeof req.query.key === "string" && req.query.key ? req.query.key.slice(0, 200) : undefined;
    try {
      res.json(await cliBridge.cronNotepad({ jobId: String(req.params.jobId), action, key }));
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.post(
    "/api/v1/cron/jobs/:jobId/notepad",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = CronNotepadBodySchema.safeParse(req.body ?? {});
      if (!parsed.success || (parsed.data.action !== "set" && parsed.data.action !== "delete")) {
        res.status(400).json({ error: "Invalid notepad payload; POST supports set/delete only" });
        return;
      }
      try {
        const result = await cliBridge.cronNotepad({
          jobId: String(req.params.jobId),
          action: parsed.data.action,
          key: parsed.data.key,
          value: parsed.data.value,
        });
        auditMutation(req, `cron.notepad.${parsed.data.action}`, String(req.params.jobId));
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // ── Hermes diagnostics (owner): quota, usage analytics, logs, doctor,
  // status, monitoring, gateway readiness, plugins, approvals assistance,
  // skill registry, and profile administration. All read-only except the
  // explicitly owner-gated profile mutations; nothing executes project or
  // approval payloads (`approvals test` is a dry-run verdict only).
  app.get(
    "/api/v1/system/hermes/usage",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const provider =
        typeof req.query.provider === "string" && /^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(req.query.provider)
          ? req.query.provider
          : undefined;
      try {
        const result = await cliBridge.usageQuota({ provider });
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(result.stdout);
        } catch {
          parsed = null;
        }
        res.json({ usage: parsed, raw: result.stdout, exitCode: result.exitCode });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/insights",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const daysRaw = Number(req.query.days ?? 30);
      const source =
        typeof req.query.source === "string" && /^[a-zA-Z0-9._-]+$/.test(req.query.source)
          ? req.query.source
          : undefined;
      try {
        res.json(await cliBridge.insights({ days: Number.isFinite(daysRaw) ? daysRaw : 30, source }));
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/logs",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        res.json(
          await cliBridge.hermesLogs({
            log: typeof req.query.log === "string" ? req.query.log : undefined,
            lines: Number(req.query.lines ?? 50),
            level: typeof req.query.level === "string" ? req.query.level : undefined,
            session: typeof req.query.session === "string" ? req.query.session : undefined,
            since: typeof req.query.since === "string" ? req.query.since : undefined,
            component: typeof req.query.component === "string" ? req.query.component : undefined,
          }),
        );
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/doctor",
    requireEntraAuth,
    requireOwner,
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        res.json(await cliBridge.doctorReport());
      } catch (err) {
        handleError(err, res, _req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/status",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        res.json(await cliBridge.statusReport({ deep: req.query.deep === "true" }));
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/monitoring",
    requireEntraAuth,
    requireOwner,
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        res.json(await cliBridge.monitoringStatus());
      } catch (err) {
        handleError(err, res, _req.correlationId);
      }
    },
  );

  // POST (not GET): `gateway ensure` may START an absent gateway or replace
  // an incompatible own-home one — a mutation, audited as such.
  app.post(
    "/api/v1/system/hermes/gateway-ensure",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const result = await cliBridge.gatewayEnsure();
        auditMutation(req, "system.gateway_ensure", "hermes-gateway");
        res.json({ ...result, ready: result.exitCode === 0 });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/gateway-status",
    requireEntraAuth,
    requireOwner,
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        res.json(await cliBridge.gatewayStatus());
      } catch (err) {
        handleError(err, res, _req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/gateway-list",
    requireEntraAuth,
    requireOwner,
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        res.json(await cliBridge.gatewayList());
      } catch (err) {
        handleError(err, res, _req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/plugins",
    requireEntraAuth,
    requireOwner,
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        res.json(await cliBridge.pluginsList());
      } catch (err) {
        handleError(err, res, _req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/plugins/:name",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!/^[a-zA-Z0-9._-]+$/.test(String(req.params.name))) {
        res.status(400).json({ error: "Invalid plugin name" });
        return;
      }
      try {
        res.json(await cliBridge.pluginShow(String(req.params.name)));
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/plugins-capabilities",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const name =
        typeof req.query.name === "string" && /^[a-zA-Z0-9._-]+$/.test(req.query.name) ? req.query.name : undefined;
      try {
        res.json(await cliBridge.pluginCapabilities(name));
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/approvals/suggestions",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const result = await cliBridge.approvalsSuggest({
          days: req.query.days === undefined ? undefined : Number(req.query.days),
          minCount: req.query.minCount === undefined ? undefined : Number(req.query.minCount),
          limit: req.query.limit === undefined ? undefined : Number(req.query.limit),
        });
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(result.stdout);
        } catch {
          parsed = null;
        }
        res.json({ suggestions: parsed, raw: result.stdout, exitCode: result.exitCode });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/system/hermes/approvals/test",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = ApprovalsTestBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid approvals test payload" });
        return;
      }
      try {
        const result = await cliBridge.approvalsTest(parsed.data);
        let verdict: unknown = null;
        try {
          verdict = JSON.parse(result.stdout);
        } catch {
          verdict = null;
        }
        // Exit codes are the verdict: 0 allow, 2 ask-approval, 3 deny.
        res.json({
          verdict:
            result.exitCode === 0 ? "allow" : result.exitCode === 2 ? "ask" : result.exitCode === 3 ? "deny" : "error",
          exitCode: result.exitCode,
          detail: verdict,
          raw: result.stdout,
        });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/skills/search",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const q = typeof req.query.q === "string" ? req.query.q : "";
      if (!q.trim()) {
        res.status(400).json({ error: "Query parameter q is required" });
        return;
      }
      try {
        res.json(
          await cliBridge.skillsSearchCatalog({
            query: q,
            limit: req.query.limit === undefined ? undefined : Number(req.query.limit),
            source: typeof req.query.source === "string" ? req.query.source : undefined,
          }),
        );
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/skills/inspect",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const identifier = typeof req.query.identifier === "string" ? req.query.identifier : "";
      if (!identifier) {
        res.status(400).json({ error: "Query parameter identifier is required" });
        return;
      }
      try {
        res.json(await cliBridge.skillsInspect(identifier));
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/skills/check",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      if (
        req.query.name !== undefined &&
        (typeof req.query.name !== "string" || !/^[a-zA-Z0-9._-]+$/.test(req.query.name))
      ) {
        res.status(400).json({ error: "Invalid skill name" });
        return;
      }
      const name = typeof req.query.name === "string" ? req.query.name : undefined;
      try {
        res.json(await cliBridge.skillsCheck(name));
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/skills/list",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const profile =
        typeof req.query.profile === "string" && /^[a-zA-Z0-9._-]+$/.test(req.query.profile)
          ? req.query.profile
          : undefined;
      try {
        res.json(
          await cliBridge.skillsListCli({
            profileSlug: profile,
            source: typeof req.query.source === "string" ? req.query.source : undefined,
            enabledOnly: req.query.enabledOnly === "true",
          }),
        );
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/profiles",
    requireEntraAuth,
    requireOwner,
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        res.json(await cliBridge.profileListCli());
      } catch (err) {
        handleError(err, res, _req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/system/hermes/profiles/:slug",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!/^[a-zA-Z0-9._-]+$/.test(String(req.params.slug))) {
        res.status(400).json({ error: "Invalid profile slug" });
        return;
      }
      try {
        res.json(await cliBridge.profileShowCli(String(req.params.slug)));
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/system/hermes/profiles",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = CreateProfileBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid profile payload", details: parsed.error.flatten() });
        return;
      }
      try {
        const result = await cliBridge.profileCreateCli(parsed.data);
        auditMutation(req, "profile.create", parsed.data.profileName);
        res.status(201).json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/system/hermes/profiles/:slug/describe",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = SetProfileDescriptionBodySchema.safeParse(req.body ?? {});
      if (!parsed.success || !/^[a-zA-Z0-9._-]+$/.test(String(req.params.slug))) {
        res.status(400).json({ error: "Invalid describe payload or slug" });
        return;
      }
      try {
        const result = await cliBridge.profileDescribe(String(req.params.slug), parsed.data.text);
        auditMutation(req, "profile.describe", String(req.params.slug));
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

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
      pendingRestore: deps.config.dbPath !== ":memory:" && existsSync(`${deps.config.dbPath}.restore-pending`),
    });
  });

  // Redacted recent structured logs from in-memory ring buffer (owner-only).
  app.get("/api/v1/system/logs", requireEntraAuth, requireOwner, (req: AuthenticatedRequest, res: Response) => {
    const levelRaw = typeof req.query.level === "string" ? req.query.level : "warn";
    const minLevel: LogLevel =
      levelRaw === "debug" || levelRaw === "info" || levelRaw === "warn" || levelRaw === "error" ? levelRaw : "warn";
    const limitRaw = Number(req.query.limit ?? 100);
    const correlationId =
      typeof req.query.correlationId === "string" && req.query.correlationId.trim()
        ? req.query.correlationId.trim()
        : undefined;
    const logs = getRecentLogs({
      minLevel,
      limit: Number.isFinite(limitRaw) ? limitRaw : 100,
      correlationId,
    });
    res.json({ logs, count: logs.length, minLevel });
  });

  // Owner-only graceful restart of the integration service (launchd/systemd/Docker KeepAlive respawns it).
  app.post("/api/v1/system/restart", requireEntraAuth, requireOwner, (req: AuthenticatedRequest, res: Response) => {
    if (req.body?.confirmed !== true) {
      res.status(428).json({
        error: "Explicit confirmation is required before restarting the integration service.",
        code: "CONFIRMATION_REQUIRED",
      });
      return;
    }
    deps.store.appendAuditEvent({
      correlationId: req.correlationId ?? randomUUID(),
      actorOid: oidOf(req),
      tenantId: tenantOf(req),
      action: "system.restart",
      target: "integration-service",
      outcome: "allowed",
    });
    broadcastEvent({ type: "system.restarting", payload: { actorOid: oidOf(req) } });
    if (deps.requestRestart) {
      const trigger = deps.requestRestart;
      const timer = setTimeout(() => trigger(), 250);
      timer.unref?.();
      res.status(202).json({
        ok: true,
        restarting: true,
        message:
          "Integration service is draining and restarting. Your supervisor (launchd/systemd/Docker) will bring it back online in a few seconds.",
      });
      return;
    }
    res.status(202).json({
      ok: true,
      restarting: false,
      message: "Restart requested, but no process supervisor hook is attached in this runtime.",
    });
  });

  // Owner-only Hermes gateway restart via CLI bridge.
  app.post(
    "/api/v1/system/restart-gateway",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      if (req.body?.confirmed !== true) {
        res.status(428).json({
          error: "Explicit confirmation is required before restarting the Hermes gateway.",
          code: "CONFIRMATION_REQUIRED",
        });
        return;
      }
      try {
        const result = await cliBridge.restartGateway();
        broadcastEvent({ type: "system.gateway_restarted", payload: { actorOid: oidOf(req) } });
        deps.store.appendAuditEvent({
          correlationId: req.correlationId ?? randomUUID(),
          actorOid: oidOf(req),
          tenantId: tenantOf(req),
          action: "system.restart_gateway",
          target: "hermes-gateway",
          outcome: "allowed",
        });
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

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
