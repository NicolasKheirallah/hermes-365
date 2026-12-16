import type { Express, Response } from "express";
import { randomUUID } from "node:crypto";
import { DecisionBodySchema, DiscussionBodySchema } from "@hermes365/contracts";
import { computeApprovalPayloadHash, generateApprovalNonce, sanitizeForTeams } from "@hermes365/auth";
import { handleError, type ApiContext, type AuthenticatedRequest } from "./context.js";

export function registerDiscussionsRoutes(app: Express, ctx: ApiContext): void {
  const {
    deps,
    auditMutation,
    events: { broadcastEvent },
    auth: { oidOf, requireEntraAuth, requireOwner, requireCollaborator },
    profiles: { projectService, discussionOrchestrator, getProfiles },
  } = ctx;

  app.get("/api/v1/projects/:id/discussions", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ discussions: deps.store.listProjectDiscussions(String(req.params.id)) });
  });

  app.post(
    "/api/v1/projects/:id/discussions",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = DiscussionBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid discussion request", details: parsed.error.flatten() });
        return;
      }
      if (deps.store.listActiveRuns().length >= deps.config.maxConcurrentRuns) {
        res.status(429).json({ error: "Maximum concurrent runs limit reached" });
        return;
      }
      const knownSlugs = new Set(getProfiles().map((p) => p.slug));
      const unknownParticipants = parsed.data.participants.filter((s) => !knownSlugs.has(s));
      if (unknownParticipants.length > 0) {
        res.status(400).json({ error: `Unknown Hermes profile(s): ${unknownParticipants.join(", ")}` });
        return;
      }
      if (parsed.data.synthesizerSlug && !knownSlugs.has(parsed.data.synthesizerSlug)) {
        res.status(400).json({ error: `Unknown Hermes profile: ${parsed.data.synthesizerSlug}` });
        return;
      }
      try {
        const discussionId = randomUUID();
        const stream = req.query.stream === "1";
        const abortController = new AbortController();
        req.on("close", () => abortController.abort());
        if (stream) {
          res.setHeader("Content-Type", "text/event-stream");
          res.setHeader("Cache-Control", "no-store");
          res.setHeader("Connection", "keep-alive");
          const heartbeat = setInterval(() => {
            try {
              if (res.writableLength <= 1_000_000) res.write(`: heartbeat ${Date.now()}\n\n`);
            } catch {
              clearInterval(heartbeat);
            }
          }, 15_000);
          heartbeat.unref?.();
          res.on("close", () => clearInterval(heartbeat));
        }
        const collectedTurns: Array<{ profileSlug: string; text: string }> = [];
        const writeTurn = (turn: unknown) => {
          broadcastEvent({ type: "discussion.turn", payload: { projectId: project.id, turn } });
          const t = turn as { profileSlug: string; text: string };
          collectedTurns.push({ profileSlug: t.profileSlug, text: t.text });
          // Incremental persistence: a crash/disconnect mid-discussion keeps completed turns.
          deps.store.saveProjectDiscussion({
            id: discussionId,
            projectId: project.id,
            topic: parsed.data.topic,
            participants: parsed.data.participants,
            turns: collectedTurns.map((t) => ({ profileSlug: t.profileSlug, output: t.text })),
            synthesis: "",
            createdByOid: oidOf(req),
          });
          if (stream) {
            res.write(`event: turn\ndata: ${JSON.stringify({ turn })}\n\n`);
          }
        };
        const result = await discussionOrchestrator.runDiscussion({
          discussionId,
          projectId: project.id,
          topic: parsed.data.topic,
          participants: parsed.data.participants,
          rounds: parsed.data.rounds,
          synthesizerSlug: parsed.data.synthesizerSlug ?? project.chiefAgentSlug,
          // Atomic per-turn reservation against the real service-wide cap
          // (the route check above is only an early 429 hint).
          maxConcurrentRuns: deps.config.maxConcurrentRuns,
          onTurn: writeTurn,
          onApprovalRequired: (info) => {
            // Surface discussion approvals in the shared Approval Center (and
            // broadcast so connected tabs fire the activity ping), mirroring
            // the Teams bot approval branch. Orchestrator guards callback throws.
            const base = {
              runId: info.runId,
              profileSlug: info.profileSlug,
              projectId: project.id,
              actionType: info.actionType,
              summary: info.summary,
              resourceTarget: info.resourceTarget,
              riskLevel: info.riskLevel,
              payloadHash: computeApprovalPayloadHash({
                runId: info.runId,
                profileSlug: info.profileSlug,
                actionType: info.actionType,
                resourceTarget: info.resourceTarget,
                summary: info.summary,
              }),
              nonce: generateApprovalNonce(),
              requestedBy: info.profileSlug,
              ttlSeconds: deps.config.approvalTtlSeconds,
              gatewayRequestId: info.requestId ?? (info.approvalId || null),
              gatewayChoices: info.choices ?? [],
              executionGeneration: info.executionGeneration ?? null,
              command: info.command ?? null,
              description: info.description ?? null,
            };
            let approval: ReturnType<typeof deps.store.createApprovalRequest>;
            try {
              approval = deps.store.createApprovalRequest({ ...base, id: info.approvalId || undefined });
            } catch {
              // Upstream approval-id collision (or transient DB error):
              // retry once with a locally generated id so the approval is
              // still decidable instead of wedging the paused run.
              approval = deps.store.createApprovalRequest(base);
            }
            broadcastEvent({
              type: "approval.created",
              payload: { approvalId: approval.id, profileSlug: info.profileSlug },
            });
          },
          signal: abortController.signal,
        });
        broadcastEvent({
          type: "discussion.completed",
          payload: { projectId: project.id, discussionId: result.discussionId },
        });
        auditMutation(req, "discussion.create", project.id, project.id);
        deps.store.saveProjectDiscussion({
          id: discussionId,
          projectId: project.id,
          topic: parsed.data.topic,
          participants: parsed.data.participants,
          turns: result.turns.map((t) => ({ profileSlug: t.profileSlug, output: t.text })),
          synthesis: result.synthesis,
          createdByOid: oidOf(req),
        });
        if (stream) {
          res.write(`event: completed\ndata: ${JSON.stringify({ result })}\n\n`);
          res.end();
        } else {
          res.json(result);
        }
      } catch (err) {
        if (res.headersSent) {
          res.write(
            `event: failed\ndata: ${JSON.stringify({ error: sanitizeForTeams(err instanceof Error ? err.message : String(err)) })}\n\n`,
          );
          res.end();
        } else {
          handleError(err, res, req.correlationId);
        }
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/discussions/:discussionId/post-to-channel",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const discussion = deps.store.listProjectDiscussions(project.id).find((d) => d.id === req.params.discussionId);
      if (!discussion) {
        res.status(404).json({ error: "Discussion not found for this project" });
        return;
      }
      if (!discussion.synthesis.trim()) {
        res.status(409).json({ error: "No synthesis stored for this discussion" });
        return;
      }
      const mapping = deps.store.getConversationMappingByProject(project.id);
      if (!mapping) {
        res.status(404).json({
          error:
            "No Teams conversation is bound to this project yet. Message the Chief of Staff in the project channel first.",
        });
        return;
      }
      try {
        await deps.proactiveSender.send({
          conversationId: mapping.conversationId,
          serviceUrl: mapping.serviceUrl,
          text: `Discussion synthesis for ${discussion.topic}:\n\n${discussion.synthesis.slice(0, 3500)}`,
        });
        auditMutation(req, "discussion.post_to_channel", discussion.id, project.id);
        res.json({ ok: true, conversationId: mapping.conversationId });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get("/api/v1/projects/:id/decisions", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    res.json({ decisions: deps.store.listDecisions(String(req.params.id)) });
  });

  app.post(
    "/api/v1/projects/:id/decisions",
    requireEntraAuth,
    requireCollaborator,
    (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project) {
        // Existence check first: an FK violation here would otherwise
        // surface as an unhandled HTML 500 instead of a JSON 404.
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = DecisionBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid decision payload", details: parsed.error.flatten() });
        return;
      }
      const created = deps.store.recordDecision({
        projectId: String(req.params.id),
        title: parsed.data.title,
        rationale: parsed.data.rationale,
        sourceUrl: parsed.data.sourceUrl ?? null,
        recordedByOid: oidOf(req),
      });
      auditMutation(req, "decision.create", created.id, String(req.params.id));
      res.status(201).json(created);
    },
  );

  app.delete(
    "/api/v1/projects/:id/decisions/:decisionId",
    requireEntraAuth,
    requireCollaborator,
    (req: AuthenticatedRequest, res: Response) => {
      const deleted = deps.store.deleteDecision(String(req.params.id), String(req.params.decisionId));
      if (!deleted) {
        res.status(404).json({ error: "Decision not found for this project" });
        return;
      }
      auditMutation(req, "decision.delete", String(req.params.decisionId), String(req.params.id));
      res.json({ ok: true });
    },
  );
}
