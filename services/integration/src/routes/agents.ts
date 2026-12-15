import { randomUUID } from "node:crypto";
import type { Express, Response } from "express";
import {
  CreateSessionBodySchema,
  InstallSkillBodySchema,
  SessionModelBodySchema,
  SetChiefOfStaffBodySchema,
  UpdateAgentModelBodySchema,
  UpdateMemoryBodySchema,
  UpdateSessionBodySchema,
} from "@hermes365/contracts";
import {
  discoverHermesArtifacts,
  discoverHermesSkills,
  readHermesArtifactContent,
  readHermesMemories,
  readHermesSkillContent,
  writeHermesMemory,
} from "@hermes365/hermes-client";
import { handleError, withKeyedTtlCache, type ApiContext, type AuthenticatedRequest } from "./context.js";

export function registerAgentsRoutes(app: Express, ctx: ApiContext): void {
  const {
    deps,
    auditMutation,
    events: { broadcastEvent },
    auth: { oidOf, tenantOf, requireEntraAuth, requireOwner, requireCollaborator },
    profiles: { cliBridge, getProfiles },
  } = ctx;

  // Discovery scans the Hermes home filesystem per request; cache per
  // profile for 10s (mirrors the profile-list cache precedent).
  const skillsCache = withKeyedTtlCache(
    (profileSlug: string | undefined) => discoverHermesSkills({ hermesHome: deps.config.hermesHome, profileSlug }),
    10_000,
  );
  const artifactsCache = withKeyedTtlCache(
    (profileSlug: string | undefined) => discoverHermesArtifacts({ hermesHome: deps.config.hermesHome, profileSlug }),
    10_000,
  );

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
      handleError(err, res, req.correlationId);
    }
  });

  app.patch(
    "/api/v1/agents/:slug/model",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const slug = String(req.params.slug);
      const exists = getProfiles().some((p) => p.slug === slug);
      if (!exists) {
        res.status(404).json({ error: "Agent profile not found" });
        return;
      }
      const parsed = UpdateAgentModelBodySchema.safeParse(req.body);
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
          actorOid: oidOf(req),
          tenantId: tenantOf(req),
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
        handleError(err, res, req.correlationId);
      }
    },
  );

  // Agent Session history, CRUD, model lock, skills, toolsets, and profile models
  app.get("/api/v1/agents/:slug/sessions", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const sessions = await deps.hermesClient.listSessions(String(req.params.slug));
      res.json({ sessions });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  // Server-side cross-session content search (replaces the client's
  // first-10-sessions scan): lists ALL sessions for the profile, fetches
  // messages with bounded concurrency, returns first-hit snippets.
  // Paginated: ?offset=&q= scans one PAGE_SIZE window; nextOffset/total let
  // the client walk every session (truncated=true iff unscanned remain).
  // Registered before /sessions/:sessionId so "search" isn't captured as an id.
  app.get(
    "/api/v1/agents/:slug/sessions/search",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const q = (typeof req.query.q === "string" ? req.query.q : "").trim().toLowerCase();
      if (q.length < 2) {
        res.json({ hits: [], scanned: 0, failures: 0, truncated: false, total: 0, nextOffset: null });
        return;
      }
      try {
        const slug = String(req.params.slug);
        const sessions = await deps.hermesClient.listSessions(slug);
        const ids = sessions.map((s) => String(s.id ?? s.session_id ?? s.sessionId ?? "")).filter(Boolean);
        const PAGE_SIZE = 100;
        const offsetRaw = Number(req.query.offset ?? 0);
        const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? Math.trunc(offsetRaw) : 0;
        const toScan = ids.slice(offset, offset + PAGE_SIZE);
        const nextOffset = offset + PAGE_SIZE < ids.length ? offset + PAGE_SIZE : null;
        const indexed: Array<{ index: number; sessionId: string; snippet: string }> = [];
        let failures = 0;
        let cursor = 0;
        const worker = async (): Promise<void> => {
          while (cursor < toScan.length) {
            const index = cursor++;
            const sessionId = toScan[index] ?? "";
            try {
              const msgs = await deps.hermesClient.getSessionMessages(slug, sessionId);
              for (const m of msgs) {
                const content = typeof m.content === "string" ? m.content : typeof m.text === "string" ? m.text : "";
                const idx = content.toLowerCase().indexOf(q);
                if (idx >= 0) {
                  indexed.push({
                    index,
                    sessionId,
                    snippet: content.slice(Math.max(0, idx - 40), idx + q.length + 80),
                  });
                  break;
                }
              }
            } catch {
              failures++;
            }
          }
        };
        await Promise.all(Array.from({ length: Math.min(4, toScan.length) }, () => worker()));
        indexed.sort((a, b) => a.index - b.index);
        res.json({
          hits: indexed.map(({ sessionId, snippet }) => ({ sessionId, snippet })),
          scanned: toScan.length,
          failures,
          truncated: nextOffset !== null,
          total: ids.length,
          nextOffset,
        });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/agents/:slug/sessions",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = CreateSessionBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid session payload" });
        return;
      }
      try {
        const created = await deps.hermesClient.createSession(String(req.params.slug), parsed.data);
        auditMutation(req, "session.create", String(req.params.slug));
        res.status(201).json(created);
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/agents/:slug/sessions/:sessionId",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        res.json(await deps.hermesClient.getSession(String(req.params.slug), String(req.params.sessionId)));
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.patch(
    "/api/v1/agents/:slug/sessions/:sessionId",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = UpdateSessionBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid session payload" });
        return;
      }
      try {
        res.json(
          await deps.hermesClient.updateSession(String(req.params.slug), String(req.params.sessionId), parsed.data),
        );
        auditMutation(req, "session.update", String(req.params.sessionId));
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.delete(
    "/api/v1/agents/:slug/sessions/:sessionId",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        await deps.hermesClient.deleteSession(String(req.params.slug), String(req.params.sessionId));
        auditMutation(req, "session.delete", String(req.params.sessionId));
        res.json({ ok: true });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/agents/:slug/sessions/:sessionId/model",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = SessionModelBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid model payload" });
        return;
      }
      try {
        await deps.hermesClient.lockSessionModel(
          String(req.params.slug),
          String(req.params.sessionId),
          parsed.data.model,
        );
        auditMutation(req, "session.model_lock", String(req.params.sessionId));
        res.json({ ok: true });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/skills/install",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = InstallSkillBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid skill install payload", details: parsed.error.flatten() });
        return;
      }
      if (!parsed.data.confirmed) {
        res.status(428).json({
          error: "Explicit confirmation is required before installing a skill (supply-chain risk).",
          code: "CONFIRMATION_REQUIRED",
        });
        return;
      }
      try {
        const result = await cliBridge.installSkill({
          identifier: parsed.data.identifier,
          category: parsed.data.category,
          name: parsed.data.name,
        });
        auditMutation(req, "skill.install", parsed.data.identifier);
        res.status(201).json({ ok: true, output: result.stdout });
      } catch (err) {
        deps.store.appendAuditEvent({
          correlationId: req.correlationId ?? randomUUID(),
          actorOid: oidOf(req),
          tenantId: tenantOf(req),
          action: "skill.install",
          target: parsed.data.identifier,
          outcome: "denied",
          metadata: { error: err instanceof Error ? err.message.slice(0, 200) : String(err) },
        });
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get("/api/v1/skills", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const profileSlug =
      typeof req.query.profile === "string" && /^[a-zA-Z0-9._-]+$/.test(req.query.profile)
        ? req.query.profile
        : undefined;
    const skills = skillsCache(profileSlug);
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
    const skills = skillsCache(String(req.params.slug));
    res.json({ skills });
  });

  app.get("/api/v1/agents/:slug/toolsets", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      res.json(await deps.hermesClient.listToolsets(String(req.params.slug)));
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.get("/api/v1/agents/:slug/models", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      res.json(await deps.hermesClient.listProfileModels(String(req.params.slug)));
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.get(
    "/api/v1/agents/:slug/sessions/:sessionId/messages",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const messages = await deps.hermesClient.getSessionMessages(
          String(req.params.slug),
          String(req.params.sessionId),
        );
        res.json({ messages });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/agents/:slug/sessions/:sessionId/fork",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const forked = await deps.hermesClient.forkSession(String(req.params.slug), String(req.params.sessionId));
        auditMutation(req, "session.fork", String(req.params.sessionId));
        res.status(201).json(forked);
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // Agent Memory (MEMORY.md / USER.md): read/write strictly within profile memories/
  app.get(
    "/api/v1/agents/:slug/memory",
    requireEntraAuth,
    requireCollaborator,
    (req: AuthenticatedRequest, res: Response) => {
      const slug = String(req.params.slug);
      const files = readHermesMemories({ hermesHome: deps.config.hermesHome, profileSlug: slug });
      res.json({ profileSlug: slug, files });
    },
  );

  app.put("/api/v1/agents/:slug/memory", requireEntraAuth, requireOwner, (req: AuthenticatedRequest, res: Response) => {
    const slug = String(req.params.slug);
    const parsed = UpdateMemoryBodySchema.safeParse(req.body);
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
      actorOid: oidOf(req),
      tenantId: tenantOf(req),
      action: "agent.memory.update",
      target: `${slug}/${parsed.data.fileName}`,
      outcome: "allowed",
    });
    res.json({ file: updated });
  });

  // Artifacts browser (read-only from ~/.hermes/artifacts/ and profile artifacts)
  app.get("/api/v1/artifacts", requireEntraAuth, requireCollaborator, (req: AuthenticatedRequest, res: Response) => {
    const profileSlug = typeof req.query.profile === "string" ? req.query.profile : undefined;
    const artifacts = artifactsCache(profileSlug);
    res.json({ artifacts });
  });

  app.get(
    "/api/v1/artifacts/:artifactId",
    requireEntraAuth,
    requireCollaborator,
    (req: AuthenticatedRequest, res: Response) => {
      const artifact = readHermesArtifactContent({
        hermesHome: deps.config.hermesHome,
        artifactId: String(req.params.artifactId),
      });
      if (!artifact) {
        res.status(404).json({ error: "Artifact not found or not previewable" });
        return;
      }
      res.json(artifact);
    },
  );

  // Chief of Staff selector (persisted in SQLite app_settings)
  app.post(
    "/api/v1/config/chief-of-staff",
    requireEntraAuth,
    requireOwner,
    (req: AuthenticatedRequest, res: Response) => {
      const parsed = SetChiefOfStaffBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid profileSlug" });
        return;
      }
      deps.store.setSetting("chief_of_staff_slug", parsed.data.profileSlug);
      deps.store.appendAuditEvent({
        correlationId: req.correlationId ?? randomUUID(),
        actorOid: oidOf(req),
        tenantId: tenantOf(req),
        action: "config.chief_of_staff.update",
        target: parsed.data.profileSlug,
        outcome: "allowed",
      });
      broadcastEvent({ type: "config.updated", payload: { chiefOfStaffSlug: parsed.data.profileSlug } });
      res.json({ ok: true, chiefOfStaffSlug: parsed.data.profileSlug });
    },
  );
}
