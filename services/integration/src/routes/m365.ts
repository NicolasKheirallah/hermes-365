import type { Express, Response } from "express";
import { MicrosoftGraphClient } from "@hermes365/microsoft-graph";
import { SharePointPublishBodySchema, TeamsActivityNotificationBodySchema } from "@hermes365/contracts";
import { handleError, type ApiContext, type AuthenticatedRequest } from "./context.js";

export function registerM365Routes(app: Express, ctx: ApiContext): void {
  const {
    auditMutation,
    getGraphToken,
    auth: { oidOf, requireEntraAuth, requireOwner },
    profiles: { projectService },
  } = ctx;

  // Extended Microsoft Graph routes (Calendar, SharePoint search/read/write, Planner plans/buckets, Teams Activity)
  app.get("/api/v1/m365/calendar/upcoming", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = await getGraphToken(req, res, ["Calendars.Read"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      const { items, truncated } = await graph.listUpcomingCalendarEvents(10);
      res.json({ events: items, truncated });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.get("/api/v1/m365/sharepoint/sites", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = await getGraphToken(req, res, ["Sites.Read.All"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      const { items, truncated } = await graph.searchSharePointSites(String(req.query.q ?? "*"));
      res.json({ sites: items, truncated });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  // People picker for principal grants (owner-only, mirrors principals routes)
  app.get(
    "/api/v1/m365/users/search",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const graphToken = await getGraphToken(req, res, ["User.Read.All"]);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        res.json({ users: await graph.searchUsers(String(req.query.q ?? "")) });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/projects/:id/sharepoint/items/:itemId",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project?.sharepointSiteId) {
        res.status(404).json({ error: "Project not found or no SharePoint site linked" });
        return;
      }
      const graphToken = await getGraphToken(req, res, ["Sites.Selected"]);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken, allowedSiteIds: [project.sharepointSiteId] });
        const content = await graph.readDocumentAsUntrustedData(project.sharepointSiteId, String(req.params.itemId));
        res.json({ content });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/projects/:id/sharepoint/documents",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const project = projectService.listProjects().find((p) => p.id === req.params.id);
      if (!project?.sharepointSiteId) {
        res.status(404).json({ error: "Project not found or no SharePoint site linked" });
        return;
      }
      const graphToken = await getGraphToken(req, res, ["Sites.Selected"]);
      if (!graphToken) return;
      const parsed = SharePointPublishBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid SharePoint document payload", details: parsed.error.flatten() });
        return;
      }
      if (!parsed.data.confirmed) {
        res.status(428).json({
          error: "Explicit confirmation is required before publishing to SharePoint (Standard Guardrails).",
          code: "CONFIRMATION_REQUIRED",
        });
        return;
      }
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken, allowedSiteIds: [project.sharepointSiteId] });
        const created = await graph.createSharePointDocument(
          project.sharepointSiteId,
          parsed.data.path,
          parsed.data.content,
        );
        auditMutation(req, "sharepoint.document.create", parsed.data.path, project.id);
        res.status(201).json(created);
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get("/api/v1/m365/planner/plans", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = await getGraphToken(req, res, ["Tasks.ReadWrite"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      const { items, truncated } = await graph.listPlannerPlans();
      res.json({ plans: items, truncated });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.get(
    "/api/v1/m365/planner/plans/:planId/buckets",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const graphToken = await getGraphToken(req, res, ["Tasks.ReadWrite"]);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        const { items, truncated } = await graph.listPlannerBuckets(String(req.params.planId));
        res.json({ buckets: items, truncated });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/m365/teams/activity-notification",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const graphToken = await getGraphToken(req, res, ["TeamsActivity.Send"]);
      if (!graphToken) return;
      const parsed = TeamsActivityNotificationBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid activity notification payload" });
        return;
      }
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        await graph.sendTeamsActivityNotification({
          userId: oidOf(req),
          ...parsed.data,
        });
        auditMutation(req, "teams.activity_notification", oidOf(req));
        res.status(202).json({ ok: true });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );
}
