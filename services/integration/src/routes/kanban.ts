import type { Express, Response } from "express";
import { z } from "zod";
import {
  CreateKanbanTaskBodySchema,
  EditKanbanTaskBodySchema,
  KanbanAttachBodySchema,
  KanbanBatchBodySchema,
  KanbanClaimBodySchema,
  KanbanCompleteBodySchema,
  KanbanLinkBodySchema,
  KanbanNotifySubscribeBodySchema,
  KanbanNotifyUnsubscribeBodySchema,
  KanbanPromoteBodySchema,
  KanbanReassignBodySchema,
  KanbanReclaimBodySchema,
  KanbanReopenReviewBodySchema,
  KanbanRequestChangesBodySchema,
  KanbanScheduleBodySchema,
  KanbanSetModelBodySchema,
  KanbanSwarmBodySchema,
  KanbanTaskAssignBodySchema,
  KanbanTaskCommentBodySchema,
  KanbanUnlinkBodySchema,
} from "@hermes365/contracts";
import { handleError, type ApiContext, type AuthenticatedRequest } from "./context.js";
import { boundBoardSlug, makeKanbanFileGuards, requireBoundBoard } from "./kanban-shared.js";

export function registerKanbanRoutes(app: Express, ctx: ApiContext): void {
  const {
    deps,
    auditMutation,
    events: { broadcastEvent },
    profiles: { cliBridge, projectService },
    auth: { requireEntraAuth, requireCollaborator },
  } = ctx;

  const { guardExistingFile } = makeKanbanFileGuards(deps.config, projectService);
  const findProject = (id: string) => projectService.listProjects().find((p) => p.id === id);

  // NOTE: the generic transition route (…/tasks/:taskId/:action) is
  // registered LAST in this file. Express matches in registration order,
  // so registering it first shadowed every specific action route
  // (assign/comment/link/archive/…) with a 400 "Invalid Kanban transition
  // action". Live-verified 2026-12-15 via the Kanban dialog Assign button.
  app.post(
    "/api/v1/projects/:id/kanban/swarm",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = KanbanSwarmBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid swarm goal" });
        return;
      }
      if (deps.store.listActiveRuns().length >= deps.config.maxConcurrentRuns) {
        res.status(429).json({ error: "Maximum concurrent runs limit reached" });
        return;
      }
      const boardSlug = requireBoundBoard(project, res);
      if (!boardSlug) return;
      try {
        const result = await cliBridge.launchKanbanSwarm({
          boardSlug,
          goal: parsed.data.goal,
          verifier: parsed.data.verifier,
          synthesizer: parsed.data.synthesizer,
          workers: parsed.data.workers,
          tenant: parsed.data.tenant,
          priority: parsed.data.priority,
          createdBy: parsed.data.createdBy,
          idempotencyKey: parsed.data.idempotencyKey,
        });
        auditMutation(req, "kanban.swarm", project.id, project.id);
        broadcastEvent({ type: "kanban.swarm_launched", payload: { projectId: project.id } });
        res.status(201).json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get("/api/v1/projects/:id/kanban", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const boardSlug = boundBoardSlug(project);
    if (!boardSlug) {
      res.json({ boardSlug: null, tasks: [] });
      return;
    }
    try {
      const tasks = await cliBridge.listKanbanTasks(boardSlug);
      res.json({ boardSlug, tasks });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.post(
    "/api/v1/projects/:id/kanban/tasks",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = CreateKanbanTaskBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid task payload", details: parsed.error.flatten() });
        return;
      }
      const boardSlug = requireBoundBoard(project, res);
      if (!boardSlug) return;
      try {
        const result = await cliBridge.createKanbanTask({
          boardSlug,
          ...parsed.data,
        });
        auditMutation(req, "kanban.task.create", parsed.data.title, project.id);
        res.status(201).json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // Kanban boards, task show/assign/comment/decompose, worktrees, project archive
  app.get("/api/v1/projects/:id/kanban/boards", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    // Sibling routes all 404 on unknown project ids; keep this one consistent
    // even though the board list itself is global.
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    try {
      res.json({ boards: await cliBridge.listKanbanBoards() });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.get(
    "/api/v1/projects/:id/kanban/tasks/:taskId",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const boardSlug = requireBoundBoard(project, res);
      if (!boardSlug) return;
      try {
        if (req.query.format === "json") {
          const detail = await cliBridge.showKanbanTaskJson(boardSlug, String(req.params.taskId));
          if (detail !== null) {
            res.json({ detail });
            return;
          }
          // JSON unavailable: fall through to the raw text detail.
        }
        const result = await cliBridge.showKanbanTask(boardSlug, String(req.params.taskId));
        res.json({ output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/tasks/:taskId/comment",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = KanbanTaskCommentBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid comment" });
        return;
      }
      const boardSlug = requireBoundBoard(project, res);
      if (!boardSlug) return;
      try {
        const result = await cliBridge.commentKanbanTask(boardSlug, String(req.params.taskId), parsed.data.comment);
        auditMutation(req, "kanban.task.comment", String(req.params.taskId), project.id);
        broadcastEvent({
          type: "kanban.updated",
          payload: { projectId: project.id, taskId: req.params.taskId, action: "comment" },
        });
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/tasks/:taskId/assign",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = KanbanTaskAssignBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid assignee" });
        return;
      }
      const boardSlug = requireBoundBoard(project, res);
      if (!boardSlug) return;
      try {
        const result = await cliBridge.assignKanbanTask(boardSlug, String(req.params.taskId), parsed.data.assignee);
        auditMutation(req, "kanban.task.assign", String(req.params.taskId), project.id);
        broadcastEvent({
          type: "kanban.updated",
          payload: { projectId: project.id, taskId: req.params.taskId, action: "assign" },
        });
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/tasks/:taskId/decompose",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const boardSlug = requireBoundBoard(project, res);
      if (!boardSlug) return;
      try {
        const result = await cliBridge.decomposeKanbanTask(boardSlug, String(req.params.taskId));
        auditMutation(req, "kanban.task.decompose", String(req.params.taskId), project.id);
        broadcastEvent({
          type: "kanban.updated",
          payload: { projectId: project.id, taskId: req.params.taskId, action: "decompose" },
        });
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // Kanban reviewer-loop & dependency actions
  const kanbanAction = (
    suffix: string,
    bodySchema: z.ZodTypeAny,
    run: (board: string, taskId: string, body: never) => Promise<{ stdout: string }>,
    auditAction: string,
  ) => {
    app.post(
      `/api/v1/projects/:id/kanban/tasks/:taskId/${suffix}`,
      requireEntraAuth,
      requireCollaborator,
      async (req: AuthenticatedRequest, res: Response) => {
        const project = projectService.listProjects().find((p) => p.id === req.params.id);
        if (!project) {
          res.status(404).json({ error: "Project not found" });
          return;
        }
        const parsed = bodySchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          res.status(400).json({ error: "Invalid Kanban action payload", details: parsed.error.flatten() });
          return;
        }
        const boardSlug = requireBoundBoard(project, res);
        if (!boardSlug) return;
        try {
          const result = await run(boardSlug, String(req.params.taskId), parsed.data as never);
          auditMutation(req, auditAction, String(req.params.taskId), project.id);
          broadcastEvent({
            type: "kanban.updated",
            payload: { projectId: project.id, taskId: req.params.taskId, action: suffix },
          });
          res.json({ ok: true, output: result.stdout });
        } catch (err) {
          handleError(err, res, req.correlationId);
        }
      },
    );
  };

  kanbanAction(
    "link",
    KanbanLinkBodySchema,
    (b, t, body) => cliBridge.linkKanbanTasks(b, (body as { parentId: string }).parentId, t),
    "kanban.task.link",
  );
  kanbanAction(
    "unlink",
    KanbanUnlinkBodySchema,
    (b, t, body) => cliBridge.unlinkKanbanTasks(b, (body as { parentId: string }).parentId, t),
    "kanban.task.unlink",
  );
  kanbanAction(
    "schedule",
    KanbanScheduleBodySchema,
    (b, t, body) => cliBridge.scheduleKanbanTask(b, t, (body as { reason?: string }).reason),
    "kanban.task.schedule",
  );
  kanbanAction(
    "request-changes",
    KanbanRequestChangesBodySchema,
    (b, t, body) => cliBridge.requestChanges(b, t, (body as { reason: string }).reason),
    "kanban.task.request_changes",
  );
  kanbanAction(
    "reopen-review",
    KanbanReopenReviewBodySchema,
    (b, t, body) => cliBridge.reopenReview(b, t, (body as { reason?: string }).reason),
    "kanban.task.reopen_review",
  );
  kanbanAction(
    "promote",
    KanbanPromoteBodySchema,
    (b, t, body) => cliBridge.promoteKanbanTask(b, t, (body as { reason?: string }).reason),
    "kanban.task.promote",
  );
  kanbanAction("archive", z.object({}), (b, t) => cliBridge.archiveKanbanTask(b, t), "kanban.task.archive");
  kanbanAction("specify", z.object({}), (b, t) => cliBridge.specifyKanbanTask(b, t), "kanban.task.specify");
  kanbanAction(
    "set-model",
    KanbanSetModelBodySchema,
    (b, t, body) =>
      cliBridge.setKanbanTaskModel(
        b,
        t,
        (body as { model?: string | null }).model ?? null,
        (body as { provider?: string }).provider,
      ),
    "kanban.task.set_model",
  );
  kanbanAction(
    "claim",
    KanbanClaimBodySchema,
    (b, t, body) => cliBridge.claimKanbanTask(b, t, (body as { ttlSeconds?: number }).ttlSeconds),
    "kanban.task.claim",
  );

  // Per-task extended views/actions.
  const taskBoard = (req: AuthenticatedRequest, res: Response) => {
    const project = findProject(String(req.params.id));
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return null;
    }
    const boardSlug = requireBoundBoard(project, res);
    return boardSlug ? { project, boardSlug } : null;
  };

  app.get(
    "/api/v1/projects/:id/kanban/tasks/:taskId/context",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const found = taskBoard(req, res);
      if (!found) return;
      try {
        const result = await cliBridge.getKanbanTaskContext(found.boardSlug, String(req.params.taskId));
        res.json({ output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/projects/:id/kanban/tasks/:taskId/log",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const found = taskBoard(req, res);
      if (!found) return;
      const tailRaw = Number(req.query.tail ?? "65536");
      const tail = Number.isFinite(tailRaw) ? Math.min(Math.max(Math.trunc(tailRaw), 0), 1_048_576) : 65536;
      try {
        const result = await cliBridge.getKanbanTaskLog(found.boardSlug, String(req.params.taskId), tail);
        res.json({ output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/projects/:id/kanban/tasks/:taskId/runs",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const found = taskBoard(req, res);
      if (!found) return;
      try {
        res.json({ runs: await cliBridge.getKanbanTaskRuns(found.boardSlug, String(req.params.taskId)) });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/projects/:id/kanban/tasks/:taskId/attachments",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const found = taskBoard(req, res);
      if (!found) return;
      try {
        res.json({ attachments: await cliBridge.listKanbanAttachments(found.boardSlug, String(req.params.taskId)) });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/tasks/:taskId/attachments",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const found = taskBoard(req, res);
      if (!found) return;
      const parsed = KanbanAttachBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid attachment payload", details: parsed.error.flatten() });
        return;
      }
      const realPath = guardExistingFile(parsed.data.path, 25 * 1024 * 1024);
      if (!realPath) {
        res.status(400).json({ error: "Attachment file must exist (≤25 MiB) inside an allowed workspace directory" });
        return;
      }
      try {
        const result = await cliBridge.attachKanbanTask(found.boardSlug, String(req.params.taskId), realPath, {
          name: parsed.data.name,
          contentType: parsed.data.contentType,
          author: parsed.data.author,
        });
        auditMutation(req, "kanban.task.attach", String(req.params.taskId), found.project.id);
        broadcastEvent({
          type: "kanban.updated",
          payload: { projectId: found.project.id, taskId: req.params.taskId, action: "attach" },
        });
        res.status(201).json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.delete(
    "/api/v1/projects/:id/kanban/attachments/:attachmentId",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const found = taskBoard(req, res);
      if (!found) return;
      try {
        const result = await cliBridge.removeKanbanAttachment(found.boardSlug, String(req.params.attachmentId));
        auditMutation(req, "kanban.task.attach_rm", String(req.params.attachmentId), found.project.id);
        broadcastEvent({
          type: "kanban.updated",
          payload: { projectId: found.project.id, taskId: req.params.attachmentId, action: "attach-rm" },
        });
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/tasks/:taskId/reclaim",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const found = taskBoard(req, res);
      if (!found) return;
      const parsed = KanbanReclaimBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid reclaim payload", details: parsed.error.flatten() });
        return;
      }
      try {
        const result = await cliBridge.reclaimKanbanTask(
          found.boardSlug,
          String(req.params.taskId),
          parsed.data.reason,
        );
        auditMutation(req, "kanban.task.reclaim", String(req.params.taskId), found.project.id);
        broadcastEvent({
          type: "kanban.updated",
          payload: { projectId: found.project.id, taskId: req.params.taskId, action: "reclaim" },
        });
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/tasks/:taskId/reassign",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const found = taskBoard(req, res);
      if (!found) return;
      const parsed = KanbanReassignBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid reassign payload", details: parsed.error.flatten() });
        return;
      }
      try {
        const result = await cliBridge.reassignKanbanTask(
          found.boardSlug,
          String(req.params.taskId),
          parsed.data.assignee,
          { reclaim: parsed.data.reclaim, reason: parsed.data.reason },
        );
        auditMutation(req, "kanban.task.reassign", String(req.params.taskId), found.project.id);
        broadcastEvent({
          type: "kanban.updated",
          payload: { projectId: found.project.id, taskId: req.params.taskId, action: "reassign" },
        });
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // Specific complete (result/summary/metadata/force) — before generic :action.
  app.post(
    "/api/v1/projects/:id/kanban/tasks/:taskId/complete",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const found = taskBoard(req, res);
      if (!found) return;
      const parsed = KanbanCompleteBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid complete payload", details: parsed.error.flatten() });
        return;
      }
      try {
        const result = await cliBridge.completeKanbanTasks(found.boardSlug, [String(req.params.taskId)], parsed.data);
        auditMutation(req, "kanban.task.complete", String(req.params.taskId), found.project.id);
        broadcastEvent({
          type: "kanban.updated",
          payload: { projectId: found.project.id, taskId: req.params.taskId, action: "complete" },
        });
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/tasks/batch",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const found = taskBoard(req, res);
      if (!found) return;
      const parsed = KanbanBatchBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid batch payload", details: parsed.error.flatten() });
        return;
      }
      try {
        const result =
          parsed.data.action === "complete"
            ? await cliBridge.completeKanbanTasks(found.boardSlug, parsed.data.taskIds, {
                result: parsed.data.result,
                summary: parsed.data.summary,
                metadata: parsed.data.metadata,
                force: parsed.data.force,
              })
            : await cliBridge.archiveKanbanTasks(found.boardSlug, parsed.data.taskIds);
        auditMutation(req, `kanban.task.batch_${parsed.data.action}`, parsed.data.taskIds.join(","), found.project.id);
        broadcastEvent({
          type: "kanban.updated",
          payload: { projectId: found.project.id, taskIds: parsed.data.taskIds, action: `batch-${parsed.data.action}` },
        });
        res.json({ ok: true, output: result.stdout, count: parsed.data.taskIds.length });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/projects/:id/kanban/tasks/:taskId/notify",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const found = taskBoard(req, res);
      if (!found) return;
      try {
        res.json({ subscriptions: await cliBridge.listKanbanNotify(found.boardSlug, String(req.params.taskId)) });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/tasks/:taskId/notify-subscribe",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const found = taskBoard(req, res);
      if (!found) return;
      const parsed = KanbanNotifySubscribeBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid notify-subscribe payload", details: parsed.error.flatten() });
        return;
      }
      try {
        const result = await cliBridge.subscribeKanbanNotify(found.boardSlug, String(req.params.taskId), parsed.data);
        auditMutation(req, "kanban.task.notify_subscribe", String(req.params.taskId), found.project.id);
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/tasks/:taskId/notify-unsubscribe",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const found = taskBoard(req, res);
      if (!found) return;
      const parsed = KanbanNotifyUnsubscribeBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid notify-unsubscribe payload", details: parsed.error.flatten() });
        return;
      }
      try {
        const result = await cliBridge.unsubscribeKanbanNotify(found.boardSlug, String(req.params.taskId), parsed.data);
        auditMutation(req, "kanban.task.notify_unsubscribe", String(req.params.taskId), found.project.id);
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // Generic transitions LAST (see note at top of registerKanbanRoutes):
  // complete/block/unblock/request-review have no specific routes.
  app.post(
    "/api/v1/projects/:id/kanban/tasks/:taskId/:action",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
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
      const boardSlug = requireBoundBoard(project, res);
      if (!boardSlug) return;
      try {
        const result = await cliBridge.transitionKanbanTask(boardSlug, String(req.params.taskId), action);
        auditMutation(req, `kanban.task.${action}`, String(req.params.taskId), project.id);
        broadcastEvent({
          type: "kanban.updated",
          payload: { projectId: project.id, taskId: req.params.taskId, action },
        });
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.patch(
    "/api/v1/projects/:id/kanban/tasks/:taskId",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = EditKanbanTaskBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid task edit payload", details: parsed.error.flatten() });
        return;
      }
      const boardSlug = requireBoundBoard(project, res);
      if (!boardSlug) return;
      try {
        const result = await cliBridge.editKanbanTask(boardSlug, String(req.params.taskId), parsed.data);
        auditMutation(req, "kanban.task.edit", String(req.params.taskId), project.id);
        broadcastEvent({
          type: "kanban.updated",
          payload: { projectId: project.id, taskId: req.params.taskId, action: "edit" },
        });
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get("/api/v1/projects/:id/kanban/stats", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const boardSlug = boundBoardSlug(project);
    if (!boardSlug) {
      res.json({ boardSlug: null, stats: null });
      return;
    }
    try {
      res.json({ boardSlug, stats: await cliBridge.getKanbanStats(boardSlug) });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });
}
