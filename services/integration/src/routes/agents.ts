import { randomUUID } from "node:crypto";
import type { Express, Response } from "express";
import {
  CreateSessionBodySchema,
  ForkSessionBodySchema,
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

  // Authoritative gateway skill list merged over the filesystem scan: the
  // FS scan knows scope accurately but misses bundled/hub skills the
  // gateway loads (e.g. repo-bundled and plugin skills); the gateway knows
  // loadability but not scope. FS entries win on slug collisions; gateway
  // fallbacks degrade to the FS-only result (honest partial data).
  const mergedSkillsCache = withKeyedTtlCache(async (profileSlug: string | undefined) => {
    const slug = profileSlug ?? deps.config.defaultChiefOfStaffSlug;
    const fsSkills = skillsCache(profileSlug);
    try {
      const raw = await deps.hermesClient.listSkills(slug);
      const items = Array.isArray(raw.data) ? (raw.data as Array<Record<string, unknown>>) : [];
      const bySlug = new Map(fsSkills.map((s) => [s.slug, s]));
      // Scope for gateway-only entries: global only if the same slug exists
      // in the global FS scan; otherwise it is loadable by this profile
      // specifically (bundled/hub/plugin skills surface per-profile).
      const globalSlugs = new Set(skillsCache(undefined).map((s) => s.slug));
      for (const item of items) {
        const slugName = String(item.slug ?? item.name ?? item.id ?? "");
        if (!slugName || bySlug.has(slugName)) continue;
        bySlug.set(slugName, {
          slug: slugName,
          name: String(item.name ?? slugName),
          description: typeof item.description === "string" ? item.description : "",
          scope: globalSlugs.has(slugName) ? "global" : "profile",
          category: typeof item.category === "string" ? item.category : null,
          tags: [],
        });
      }
      return [...bySlug.values()];
    } catch {
      return fsSkills;
    }
  }, 10_000);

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
    const refresh = req.query.refresh === "true";
    const includeUnconfigured =
      req.query.includeUnconfigured === undefined ? undefined : req.query.includeUnconfigured === "true";
    try {
      const options = await deps.hermesClient.getModelOptions(profile, { refresh, includeUnconfigured });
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
    const intParam = (v: unknown, def: number, min: number, max: number) => {
      const n = Number(v ?? def);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : def;
    };
    try {
      const page = await deps.hermesClient.listSessionsPage(String(req.params.slug), {
        limit: intParam(req.query.limit, 50, 1, 200),
        offset: intParam(req.query.offset, 0, 0, 1_000_000),
        source:
          typeof req.query.source === "string" && /^[a-zA-Z0-9._-]+$/.test(req.query.source)
            ? req.query.source
            : undefined,
        title: typeof req.query.title === "string" && req.query.title ? req.query.title.slice(0, 200) : undefined,
        includeChildren: req.query.includeChildren === "true",
        includeHidden: req.query.includeHidden === "true",
      });
      res.json({ sessions: page.sessions, limit: page.limit, offset: page.offset, hasMore: page.hasMore });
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
        // Page through ALL sessions (gateway default page is 50; the old
        // bare listSessions call silently capped search at the first 50).
        const ids: string[] = [];
        const seenIds = new Set<string>();
        {
          let pageOffset = 0;
          const MAX_SESSIONS_SCAN = 5000;
          for (;;) {
            const page = await deps.hermesClient.listSessionsPage(slug, { limit: 200, offset: pageOffset });
            for (const s of page.sessions) {
              const id = String(s.id ?? s.session_id ?? s.sessionId ?? "");
              // Pinned back-fill rows can repeat ids across pages; dedupe.
              if (id && !seenIds.has(id)) {
                seenIds.add(id);
                ids.push(id);
              }
            }
            pageOffset += page.sessions.length;
            if (!page.hasMore || page.sessions.length === 0 || ids.length >= MAX_SESSIONS_SCAN) break;
          }
        }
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
              // Oldest-first pages (bounded at 4 pages / 2000 messages per
              // session) so early content is searchable, not just the
              // gateway's latest-500 default page.
              let hitSnippet: string | null = null;
              for (let pageOff = 0; pageOff < 2000 && hitSnippet === null; pageOff += 500) {
                const msgs = await deps.hermesClient.getSessionMessages(slug, sessionId, {
                  limit: 500,
                  offset: pageOff,
                  order: "oldest",
                });
                if (msgs.length === 0) break;
                for (const m of msgs) {
                  const content = typeof m.content === "string" ? m.content : typeof m.text === "string" ? m.text : "";
                  const idx = content.toLowerCase().indexOf(q);
                  if (idx >= 0) {
                    hitSnippet = content.slice(Math.max(0, idx - 40), idx + q.length + 80);
                    break;
                  }
                }
                if (msgs.length < 500) break;
              }
              if (hitSnippet !== null) indexed.push({ index, sessionId, snippet: hitSnippet });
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

  // Session-store maintenance (CLI bridges; registered before
  // /sessions/:sessionId so "stats"/"export" are not captured as ids).
  app.get(
    "/api/v1/agents/:slug/sessions/stats",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        res.json(await cliBridge.sessionsStats(String(req.params.slug)));
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/agents/:slug/sessions/export",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const format = req.query.format === "trace" ? "trace" : "jsonl";
      if (
        req.query.sessionId !== undefined &&
        (typeof req.query.sessionId !== "string" || !/^[A-Za-z0-9._-]{1,256}$/.test(req.query.sessionId))
      ) {
        res.status(400).json({ error: "Invalid sessionId" });
        return;
      }
      const sessionId = typeof req.query.sessionId === "string" ? req.query.sessionId : undefined;
      try {
        const exported = await cliBridge.sessionsExport(String(req.params.slug), { format, sessionId });
        auditMutation(req, "session.export", sessionId ?? String(req.params.slug));
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="sessions.${format}"`);
        res.setHeader("X-Hermes365-Truncated", exported.truncated ? "true" : "false");
        res.send(exported.stdout);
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
          { provider: parsed.data.provider, modelOptions: parsed.data.modelOptions },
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

  app.get("/api/v1/skills", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const profileSlug =
      typeof req.query.profile === "string" && /^[a-zA-Z0-9._-]+$/.test(req.query.profile)
        ? req.query.profile
        : undefined;
    const skills = await mergedSkillsCache(profileSlug);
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

  app.get("/api/v1/agents/:slug/skills", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const skills = await mergedSkillsCache(String(req.params.slug));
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
        const intParam = (v: unknown, min: number, max: number) => {
          const n = Number(v);
          return v !== undefined && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : undefined;
        };
        const messages = await deps.hermesClient.getSessionMessages(
          String(req.params.slug),
          String(req.params.sessionId),
          {
            limit: intParam(req.query.limit, 1, 500),
            offset: intParam(req.query.offset, 0, 1_000_000),
            order: req.query.order === "oldest" || req.query.order === "latest" ? req.query.order : undefined,
            includeCompacted:
              req.query.includeCompacted === undefined ? undefined : req.query.includeCompacted === "true",
          },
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
      const parsed = ForkSessionBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid fork payload" });
        return;
      }
      try {
        const forked = await deps.hermesClient.forkSession(
          String(req.params.slug),
          String(req.params.sessionId),
          parsed.data,
        );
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
