import type { Express, Response } from "express";
import { existsSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import {
  CreateWorktreeBodySchema,
  HermesProjectCreateBodySchema,
  HermesProjectOpsBodySchema,
  OutlookDraftBodySchema,
  PlannerPushBodySchema,
  UpdateProjectBodySchema,
  UpsertProjectBodySchema,
  WorktreePruneBodySchema,
  WorktreeRestoreBodySchema,
  WorktreeVerdictBodySchema,
} from "@hermes365/contracts";
import { MicrosoftGraphClient } from "@hermes365/microsoft-graph";
import { buildPullRequestReviewCard } from "@hermes365/teams-adapter";
import { handleError, type ApiContext, type AuthenticatedRequest } from "./context.js";

export function registerProjectsRoutes(app: Express, ctx: ApiContext): void {
  const {
    deps,
    auditMutation,
    getGraphToken,
    events: { broadcastEvent },
    auth: { oidOf, tenantOf, requireEntraAuth, requireOwner, requireCollaborator },
    profiles: { cliBridge, projectService },
  } = ctx;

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

  app.post(
    "/api/v1/projects/import-hermes",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const imported = await projectService.importFromHermes();
        deps.store.appendAuditEvent({
          correlationId: req.correlationId ?? randomUUID(),
          actorOid: oidOf(req),
          tenantId: tenantOf(req),
          action: "project.import_hermes",
          target: `${imported.length} projects`,
          outcome: "allowed",
        });
        res.json({ projects: imported });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get("/api/v1/projects/by-channel/:channelId", requireEntraAuth, (req: AuthenticatedRequest, res: Response) => {
    const found = projectService.resolveByTeamsChannel(String(req.params.channelId));
    if (!found) {
      res.status(404).json({ error: "No project bound to this Teams channel" });
      return;
    }
    res.json(found);
  });

  app.post("/api/v1/projects", requireEntraAuth, requireOwner, (req: AuthenticatedRequest, res: Response) => {
    const parsed = UpsertProjectBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid project payload", details: parsed.error.flatten() });
      return;
    }
    try {
      const project = projectService.upsertProject(parsed.data);
      auditMutation(req, "project.create", project.id, project.id);
      res.status(201).json(project);
    } catch (err) {
      // Slug/Teams-channel UNIQUE collisions must be a JSON 409, not
      // Express's default HTML 500 (no error middleware is registered).
      if (err instanceof Error && /UNIQUE constraint failed/i.test(err.message)) {
        res.status(409).json({ error: "A project with this slug or Teams channel already exists" });
        return;
      }
      handleError(err, res, req.correlationId);
    }
  });

  // Hermes-side project creation (hermes project create), then mirror-sync
  // so the new Hermes project appears as a Hermes 365 project.
  app.post(
    "/api/v1/projects/hermes",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = HermesProjectCreateBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid Hermes project payload", details: parsed.error.flatten() });
        return;
      }
      try {
        const result = await cliBridge.createHermesProject(parsed.data);
        auditMutation(req, "project.hermes_create", parsed.data.slug ?? parsed.data.name);
        let projects: unknown = null;
        try {
          projects = await projectService.importFromHermes();
        } catch {
          projects = null;
        }
        broadcastEvent({ type: "project.updated", payload: { projectId: parsed.data.slug ?? null } });
        res.status(201).json({ ok: true, output: result.stdout, projects });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // Hermes-side operations on the project bound to this Hermes 365 project:
  // folders, rename, primary, activate, archive/restore, and board binding.
  // bind-board pushes the binding into Hermes state (project_id) instead of
  // relying on the operator running the CLI by hand.
  app.post(
    "/api/v1/projects/:id/hermes-ops",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = HermesProjectOpsBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid Hermes project operation", details: parsed.error.flatten() });
        return;
      }
      const slug = project.hermesProjectSlug ?? project.slug;
      const { action } = parsed.data;
      const need = (v: string | undefined, field: string): boolean => {
        if (v) return true;
        res.status(400).json({ error: `Field ${field} is required for ${action}` });
        return false;
      };
      try {
        let output = "";
        switch (action) {
          case "add-folder":
            if (!need(parsed.data.path, "path")) return;
            output = (
              await cliBridge.addProjectFolder(slug, parsed.data.path as string, {
                label: parsed.data.label,
                primary: parsed.data.primary,
              })
            ).stdout;
            break;
          case "remove-folder":
            if (!need(parsed.data.path, "path")) return;
            output = (await cliBridge.removeProjectFolder(slug, parsed.data.path as string)).stdout;
            break;
          case "rename":
            if (!need(parsed.data.name, "name")) return;
            output = (await cliBridge.renameHermesProject(slug, parsed.data.name as string)).stdout;
            break;
          case "set-primary":
            if (!need(parsed.data.path, "path")) return;
            output = (await cliBridge.setProjectPrimary(slug, parsed.data.path as string)).stdout;
            break;
          case "archive":
            output = (await cliBridge.archiveHermesProject(slug)).stdout;
            break;
          case "restore":
            output = (await cliBridge.restoreHermesProject(slug)).stdout;
            break;
          case "use":
            output = (await cliBridge.useHermesProject(slug)).stdout;
            break;
          case "bind-board": {
            if (parsed.data.boardSlug === undefined) {
              res.status(400).json({ error: "Field boardSlug is required for bind-board (null unbinds)" });
              return;
            }
            output = (await cliBridge.bindProjectBoard(slug, parsed.data.boardSlug)).stdout;
            deps.store.upsertProject({ ...project, hermesKanbanBoard: parsed.data.boardSlug });
            break;
          }
        }
        auditMutation(req, `project.hermes_${action.replace("-", "_")}`, project.id, project.id);
        try {
          await projectService.importFromHermes();
        } catch {
          // Hermes-side state already changed; next sync converges the mirror.
        }
        // Re-apply bind-board after resync: a single-flight import that
        // started before the CLI bind can otherwise overwrite the fresh
        // local binding with its stale snapshot (see ADR-0002 follow-up).
        if (action === "bind-board") {
          const desired = parsed.data.boardSlug ?? null;
          const current = projectService.listProjects().find((p) => p.id === project.id);
          if (current && current.hermesKanbanBoard !== desired) {
            deps.store.upsertProject({ ...current, hermesKanbanBoard: desired });
          }
        }
        broadcastEvent({ type: "project.updated", payload: { projectId: project.id } });
        const fresh = projectService.listProjects().find((p) => p.id === project.id) ?? project;
        res.json({ ok: true, output, project: fresh });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get("/api/v1/projects/:id/sharepoint", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project?.sharepointSiteId) {
      res.status(404).json({ error: "Project not found or no SharePoint site linked" });
      return;
    }
    const graphToken = await getGraphToken(req, res, ["Sites.Selected"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({
        accessToken: graphToken,
        allowedSiteIds: [project.sharepointSiteId],
      });
      const folderParam = typeof req.query.folder === "string" ? req.query.folder.trim() : "";
      const folderItemId = folderParam && folderParam.length <= 512 ? folderParam : undefined;
      const { items, truncated } = await graph.listSiteDocuments(project.sharepointSiteId, folderItemId);
      res.json({ siteId: project.sharepointSiteId, items, truncated });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.post(
    "/api/v1/projects/:id/planner/push",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = PlannerPushBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid Planner push payload" });
        return;
      }
      // Project-level plan binding: when the project names its Planner plan,
      // pushes must target it — a wrong-plan push would otherwise succeed
      // silently against any plan the caller's token can write.
      if (project.plannerPlanId && parsed.data.planId !== project.plannerPlanId) {
        res.status(409).json({
          error: "planId does not match this project's bound Planner plan",
          code: "PLANNER_PLAN_MISMATCH",
        });
        return;
      }
      const graphToken = await getGraphToken(req, res, ["Tasks.ReadWrite"]);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        const existing = deps.store.getPlannerMapping(parsed.data.kanbanTaskId);
        if (existing?.plannerTaskId) {
          // Re-push updates the existing Planner task instead of returning stale state.
          const updated = await graph.updatePlannerTask(existing.plannerTaskId, parsed.data);
          deps.store.savePlannerMapping({
            kanbanTaskId: parsed.data.kanbanTaskId,
            plannerTaskId: existing.plannerTaskId,
            planId: parsed.data.planId,
            bucketId: parsed.data.bucketId,
          });
          auditMutation(req, "planner.push.update", parsed.data.kanbanTaskId, project.id);
          res.status(200).json({
            ...updated,
            idempotentHit: false,
            updated: true,
          });
          return;
        }
        // Atomic claim first so concurrent pushes cannot both create tasks.
        const claimed = deps.store.claimPlannerMapping(
          parsed.data.kanbanTaskId,
          parsed.data.planId,
          parsed.data.bucketId,
        );
        if (!claimed) {
          res.status(409).json({ error: "Planner push already in progress for this task" });
          return;
        }
        try {
          const created = await graph.pushKanbanMilestoneToPlanner(parsed.data);
          deps.store.savePlannerMapping({
            kanbanTaskId: parsed.data.kanbanTaskId,
            plannerTaskId: created.plannerTaskId,
            planId: parsed.data.planId,
            bucketId: parsed.data.bucketId,
          });
          auditMutation(req, "planner.push.create", parsed.data.kanbanTaskId, project.id);
          res.status(201).json({ ...created, idempotentHit: false });
        } catch (err) {
          deps.store.releasePlannerClaim(parsed.data.kanbanTaskId);
          throw err;
        }
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/outlook/draft",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const graphToken = await getGraphToken(req, res, ["Mail.ReadWrite"]);
      if (!graphToken) return;
      const parsed = OutlookDraftBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid Outlook draft payload" });
        return;
      }
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        const draft = await graph.createEmailDraft(parsed.data);
        auditMutation(req, "outlook.draft.create", parsed.data.subject);
        res.status(201).json(draft);
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get("/api/v1/projects/:id/worktrees", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    if (!project.gitRepoPath) {
      // Without --repo the CLI audits the service cwd repo (Hermes 365
      // itself); refuse instead of showing the wrong project's trees.
      res.status(400).json({ error: "Bind a Git repository path in project Settings first" });
      return;
    }
    try {
      // Repo-scoped JSON audit (the old bare `worktree list` audited the
      // service cwd repo — Hermes 365 itself — not this project).
      const result = await cliBridge.listWorktrees({ repo: project.gitRepoPath ?? undefined, json: true });
      let trees: unknown = null;
      try {
        trees = JSON.parse(result.stdout);
      } catch {
        trees = null;
      }
      if (trees && typeof trees === "object") {
        const rawTrees = Array.isArray((trees as { trees?: unknown }).trees)
          ? ((trees as { trees: unknown[] }).trees as Array<Record<string, unknown>>)
          : [];
        const worktrees = rawTrees.map((t) => ({
          branch: String(t.branch ?? t.name ?? ""),
          path: String(t.path ?? t.worktree ?? t.name ?? ""),
          raw: JSON.stringify(t),
        }));
        res.json({ worktrees, trees, output: result.stdout });
        return;
      }
      const worktrees = result.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.toLowerCase().startsWith("no worktrees"))
        .map((line) => {
          const parts = line.split(/\s+/);
          const pathToken =
            parts.find((p) => p.includes(".worktrees") || p.startsWith("/")) ?? parts[parts.length - 1] ?? line;
          return { branch: parts[0] ?? line, path: pathToken, raw: line };
        });
      res.json({ worktrees, output: result.stdout });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.post(
    "/api/v1/projects/:id/worktrees",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      if (!project.gitRepoPath) {
        res.status(400).json({ error: "Bind a Git repository path in project Settings first" });
        return;
      }
      const parsed = CreateWorktreeBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid worktree payload", details: parsed.error.flatten() });
        return;
      }
      const repoRoot = resolve(project.gitRepoPath);
      const treesRoot = resolve(repoRoot, ".worktrees");
      const branchSlug = parsed.data.branch.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "task";
      const destPath = parsed.data.destPath ? resolve(parsed.data.destPath) : resolve(treesRoot, branchSlug);
      // Canonical containment: anchor on the realpath of the repo, and refuse
      // a symlinked .worktrees/ (git would follow it outside the repo).
      let canonicalDest: string;
      try {
        const realRepo = realpathSync(repoRoot);
        const realTreesRoot = resolve(realRepo, ".worktrees");
        if (existsSync(treesRoot) && realpathSync(treesRoot) !== realTreesRoot) {
          res.status(400).json({ error: "Worktree destination must be inside the repository .worktrees/ directory" });
          return;
        }
        const rel = destPath.slice(treesRoot.length + 1);
        canonicalDest = resolve(realTreesRoot, rel);
        // Nearest existing ancestor must lie on the .worktrees/ path chain.
        // Missing segments cannot be symlinks, so an ancestor above
        // .worktrees/ (fresh repo, first create) is fine; an existing
        // ancestor off-chain (symlinked subdir) is refused.
        let ancestor = canonicalDest;
        while (!existsSync(ancestor)) ancestor = resolve(ancestor, "..");
        const realAncestor = realpathSync(ancestor);
        const onChain =
          realAncestor === realTreesRoot ||
          realTreesRoot.startsWith(realAncestor + sep) ||
          realAncestor.startsWith(realTreesRoot + sep);
        if (!onChain) {
          res.status(400).json({ error: "Worktree destination must be inside the repository .worktrees/ directory" });
          return;
        }
        if (!canonicalDest.startsWith(realTreesRoot + sep)) {
          res.status(400).json({ error: "Worktree destination must be inside the repository .worktrees/ directory" });
          return;
        }
      } catch {
        res.status(400).json({ error: "Git repository path does not exist" });
        return;
      }
      try {
        const result = await cliBridge.addWorktree({
          repoPath: repoRoot,
          destPath: canonicalDest,
          branch: parsed.data.branch,
          createBranch: parsed.data.createBranch,
        });
        auditMutation(req, "worktree.add", canonicalDest, project.id);
        broadcastEvent({ type: "worktree.updated", payload: { projectId: project.id, destPath: canonicalDest } });
        res.status(201).json({ ok: true, destPath: canonicalDest, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // Reclaim merged trees/branches (hermes worktree prune). Dry-run unless
  // the owner explicitly submits dryRun:false; dirty trees are archived by
  // Hermes upstream, never deleted outright.
  app.post(
    "/api/v1/projects/:id/worktrees/prune",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      if (!project.gitRepoPath) {
        res.status(400).json({ error: "Bind a Git repository path in project Settings first" });
        return;
      }
      const parsed = WorktreePruneBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid prune payload", details: parsed.error.flatten() });
        return;
      }
      try {
        const result = await cliBridge.pruneWorktrees({
          repo: project.gitRepoPath ?? undefined,
          json: true,
          dryRun: parsed.data.dryRun,
          olderThanDays: parsed.data.olderThanDays,
          treesOnly: parsed.data.treesOnly,
          branchesOnly: parsed.data.branchesOnly,
        });
        auditMutation(req, parsed.data.dryRun ? "worktree.prune_dry_run" : "worktree.prune", project.id, project.id);
        broadcastEvent({ type: "worktree.updated", payload: { projectId: project.id } });
        let plan: unknown = null;
        try {
          plan = JSON.parse(result.stdout);
        } catch {
          plan = null;
        }
        res.json({ ok: true, dryRun: parsed.data.dryRun, plan, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/worktrees/restore",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      if (!project.gitRepoPath) {
        res.status(400).json({ error: "Bind a Git repository path in project Settings first" });
        return;
      }
      const parsed = WorktreeRestoreBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid restore payload", details: parsed.error.flatten() });
        return;
      }
      try {
        const result = await cliBridge.restoreWorktree({
          name: parsed.data.name,
          path: parsed.data.path,
          repo: project.gitRepoPath ?? undefined,
        });
        auditMutation(req, "worktree.restore", parsed.data.name, project.id);
        broadcastEvent({ type: "worktree.updated", payload: { projectId: project.id } });
        res.json({ ok: true, output: result.stdout });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get("/api/v1/projects/:id/worktrees/diff", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const project = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    if (!project.gitRepoPath) {
      res.status(400).json({ error: "Bind a Git repository path in project Settings first" });
      return;
    }
    const tree = typeof req.query.tree === "string" ? req.query.tree : "";
    if (!tree) {
      res.status(400).json({ error: "Query parameter ?tree=<worktree path> is required" });
      return;
    }
    try {
      const treesRoot = realpathSync(resolve(project.gitRepoPath, ".worktrees"));
      const realTree = realpathSync(resolve(tree));
      if (!realTree.startsWith(treesRoot + sep)) {
        res.status(403).json({ error: "Worktree path is outside the project .worktrees/ directory" });
        return;
      }
      const diff = await cliBridge.getWorktreeDiff(realTree);
      const MAX_DIFF_CHARS = 100_000;
      res.json({
        tree: realTree,
        status: diff.status,
        stat: diff.stat,
        diff: diff.diff.length > MAX_DIFF_CHARS ? `${diff.diff.slice(0, MAX_DIFF_CHARS)}\n[TRUNCATED]` : diff.diff,
        truncated: diff.diff.length > MAX_DIFF_CHARS,
      });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  // Worktree verdict: posts a PR-review card to the bound Teams conversation
  // via the proactive sender (same latest-mapping pattern as discussions).
  app.post(
    "/api/v1/projects/:id/worktrees/verdict",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const parsed = WorktreeVerdictBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid verdict payload", details: parsed.error.flatten() });
        return;
      }
      // Prefer this project's bound channel; fall back to the latest global
      // conversation (single-workspace deployments bind one channel anyway).
      const projectMapping = deps.store.getConversationMappingByProject(project.id);
      const latestMapping = deps.store.listLatestConversationMapping();
      const mapping = projectMapping
        ? { conversationId: projectMapping.conversationId, serviceUrl: projectMapping.serviceUrl }
        : latestMapping;
      if (!mapping) {
        res.status(409).json({
          error: "No Teams conversation is bound yet. Message the bot in Teams first, then post the verdict.",
          code: "NO_TEAMS_CONVERSATION",
        });
        return;
      }
      try {
        const card = buildPullRequestReviewCard({
          branchName: parsed.data.branchName,
          summary:
            parsed.data.summary ??
            `${parsed.data.branchName} reviewed from Hermes 365 Deliverables (${parsed.data.verdict === "approved" ? "approved" : "changes requested"}).`,
          reviewerSlug: oidOf(req),
          verdict: parsed.data.verdict,
        });
        await deps.proactiveSender.send({
          conversationId: mapping.conversationId,
          serviceUrl: mapping.serviceUrl,
          card,
        });
        auditMutation(req, "worktree.verdict", parsed.data.branchName, project.id);
        // Couple "changes requested" to the kanban task bound to this branch
        // (when resolvable) via the same request-changes transition the
        // drawer uses — best-effort: the card already posted, so failures
        // are reported in the response, never thrown after delivery.
        let kanbanTransitioned = false;
        if (parsed.data.verdict === "changes_requested" && project.hermesKanbanBoard) {
          try {
            const tasks = await cliBridge.listKanbanTasks(project.hermesKanbanBoard);
            const task = tasks.find((t) => t.branchName === parsed.data.branchName);
            if (task) {
              await cliBridge.requestChanges(
                project.hermesKanbanBoard,
                task.id,
                parsed.data.summary ?? `Changes requested on ${parsed.data.branchName} (Deliverables verdict).`,
              );
              kanbanTransitioned = true;
              auditMutation(req, "worktree.verdict_transition", task.id, project.id);
            }
          } catch {
            kanbanTransitioned = false;
          }
        }
        broadcastEvent({
          type: "worktree.updated",
          payload: { projectId: project.id, branchName: parsed.data.branchName },
        });
        res.json({ ok: true, verdict: parsed.data.verdict, kanbanTransitioned });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.delete("/api/v1/projects/:id", requireEntraAuth, requireOwner, (req: AuthenticatedRequest, res: Response) => {
    const archived = deps.store.archiveProject(String(req.params.id));
    if (archived) auditMutation(req, "project.archive", String(req.params.id), String(req.params.id));
    if (!archived) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    res.json({ ok: true, archived: true });
  });

  // Project metadata update (SharePoint, Git repo, status, approval policy)
  app.patch("/api/v1/projects/:id", requireEntraAuth, requireOwner, (req: AuthenticatedRequest, res: Response) => {
    const existing = projectService.listProjects().find((p) => p.id === req.params.id);
    if (!existing) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const parsed = UpdateProjectBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid project patch", details: parsed.error.flatten() });
      return;
    }
    const updated = deps.store.upsertProject({
      ...existing,
      ...parsed.data,
    });
    auditMutation(req, "project.update", updated.id, updated.id);
    broadcastEvent({ type: "project.updated", payload: { projectId: updated.id } });
    res.json({ project: updated });
  });
}
