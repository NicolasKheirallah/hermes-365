import { existsSync } from "node:fs";
import type { Express, Response } from "express";
import {
  CreateKanbanBoardBodySchema,
  KanbanBoardRenameBodySchema,
  KanbanBoardTransferBodySchema,
  KanbanBoardWorkdirBodySchema,
  KanbanDispatchBodySchema,
  KanbanGcBodySchema,
} from "@hermes365/contracts";
import { handleError, type ApiContext, type AuthenticatedRequest } from "./context.js";
import { makeKanbanFileGuards, requireBoundBoard } from "./kanban-shared.js";

/**
 * Board-level Kanban routes: assignees, diagnostics, dispatch, repair/gc,
 * and board administration (create/rename/workdir/archive/export/import).
 * Registered BEFORE the task routes in kanban.ts; the generic
 * :taskId/:action transition route stays last there.
 */
export function registerKanbanBoardsRoutes(app: Express, ctx: ApiContext): void {
  const {
    deps,
    auditMutation,
    events: { broadcastEvent },
    profiles: { cliBridge, projectService },
    auth: { requireEntraAuth, requireCollaborator, requireOwner },
  } = ctx;
  const { guardExistingFile, guardNewFileInAllowedRoot } = makeKanbanFileGuards(deps.config, projectService);
  const findProject = (id: string) => projectService.listProjects().find((p) => p.id === id);

  // --- Extended Kanban surface (all specific routes register BEFORE the
  // generic :action route in kanban.ts; see the ordering note there). ---

  app.get(
    "/api/v1/projects/:id/kanban/assignees",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = findProject(String(req.params.id));
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const boardSlug = requireBoundBoard(project, res);
      if (!boardSlug) return;
      try {
        res.json({ assignees: await cliBridge.listKanbanAssignees(boardSlug) });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/projects/:id/kanban/diagnostics",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = findProject(String(req.params.id));
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const boardSlug = requireBoundBoard(project, res);
      if (!boardSlug) return;
      const severityRaw = String(req.query.severity ?? "");
      const severity =
        severityRaw === "warning" || severityRaw === "error" || severityRaw === "critical" ? severityRaw : undefined;
      const taskId = typeof req.query.task === "string" && req.query.task ? req.query.task : undefined;
      try {
        res.json({ diagnostics: await cliBridge.getKanbanDiagnostics(boardSlug, { severity, taskId }) });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/dispatch",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = findProject(String(req.params.id));
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = KanbanDispatchBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid dispatch payload", details: parsed.error.flatten() });
        return;
      }
      const boardSlug = requireBoundBoard(project, res);
      if (!boardSlug) return;
      try {
        const result = await cliBridge.dispatchKanbanBoard(boardSlug, parsed.data);
        auditMutation(req, "kanban.dispatch", boardSlug, project.id);
        broadcastEvent({
          type: "kanban.updated",
          payload: { projectId: project.id, action: "dispatch", dryRun: Boolean(parsed.data.dryRun) },
        });
        res.json({ ok: true, result });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/repair",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = findProject(String(req.params.id));
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const boardSlug = requireBoundBoard(project, res);
      if (!boardSlug) return;
      try {
        const result = await cliBridge.repairKanbanBoard(boardSlug);
        auditMutation(req, "kanban.board.repair", boardSlug, project.id);
        res.json({ ok: true, result });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/gc",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = findProject(String(req.params.id));
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = KanbanGcBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid gc payload", details: parsed.error.flatten() });
        return;
      }
      const boardSlug = requireBoundBoard(project, res);
      if (!boardSlug) return;
      try {
        const result = await cliBridge.gcKanbanBoard(boardSlug, parsed.data);
        auditMutation(req, "kanban.board.gc", boardSlug, project.id);
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // Board administration (owner-only; project must exist, board need not be
  // the project's bound board for create/rename/workdir/archive).
  app.post(
    "/api/v1/projects/:id/kanban/boards",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = findProject(String(req.params.id));
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = CreateKanbanBoardBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid board payload", details: parsed.error.flatten() });
        return;
      }
      try {
        const { slug, ...opts } = parsed.data;
        const result = await cliBridge.createKanbanBoard(slug, opts);
        auditMutation(req, "kanban.board.create", slug, project.id);
        res.status(201).json({ ok: true, slug, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/boards/:boardSlug/rename",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = findProject(String(req.params.id));
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = KanbanBoardRenameBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid board name", details: parsed.error.flatten() });
        return;
      }
      try {
        const result = await cliBridge.renameKanbanBoard(String(req.params.boardSlug), parsed.data.name);
        auditMutation(req, "kanban.board.rename", String(req.params.boardSlug), project.id);
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/boards/:boardSlug/set-default-workdir",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = findProject(String(req.params.id));
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = KanbanBoardWorkdirBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid workdir payload", details: parsed.error.flatten() });
        return;
      }
      try {
        const result = await cliBridge.setKanbanBoardWorkdir(
          String(req.params.boardSlug),
          parsed.data.path || undefined,
        );
        auditMutation(req, "kanban.board.set_default_workdir", String(req.params.boardSlug), project.id);
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/boards/:boardSlug/archive",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = findProject(String(req.params.id));
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      try {
        const result = await cliBridge.archiveKanbanBoard(String(req.params.boardSlug));
        auditMutation(req, "kanban.board.archive", String(req.params.boardSlug), project.id);
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/boards/:boardSlug/export",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = findProject(String(req.params.id));
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = KanbanBoardTransferBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid export payload", details: parsed.error.flatten() });
        return;
      }
      const outputPath = guardNewFileInAllowedRoot(parsed.data.path, ".tar.gz");
      if (!outputPath) {
        res.status(400).json({ error: "Export path must be a .tar.gz file inside an allowed workspace directory" });
        return;
      }
      if (existsSync(outputPath)) {
        res.status(400).json({ error: "Export path already exists; refusing to overwrite it" });
        return;
      }
      try {
        const result = await cliBridge.exportKanbanBoard(String(req.params.boardSlug), outputPath);
        auditMutation(req, "kanban.board.export", String(req.params.boardSlug), project.id);
        res.json({ ok: true, output: result.stdout, path: outputPath });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/kanban/boards/import",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = findProject(String(req.params.id));
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = KanbanBoardTransferBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid import payload", details: parsed.error.flatten() });
        return;
      }
      if (!parsed.data.confirmed) {
        res.status(428).json({
          error: "Explicit confirmation is required before importing a board archive (Standard Guardrails).",
          code: "CONFIRMATION_REQUIRED",
        });
        return;
      }
      const archivePath = guardExistingFile(parsed.data.path, 512 * 1024 * 1024, ".tar.gz");
      if (!archivePath) {
        res
          .status(400)
          .json({ error: "Import archive must be an existing .tar.gz inside an allowed workspace directory" });
        return;
      }
      try {
        const result = await cliBridge.importKanbanBoard(archivePath, parsed.data.asSlug);
        auditMutation(req, "kanban.board.import", parsed.data.asSlug ?? archivePath, project.id);
        res.status(201).json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );
}
