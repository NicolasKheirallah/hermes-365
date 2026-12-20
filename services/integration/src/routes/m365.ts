import type { Express, Response } from "express";
import { MicrosoftGraphClient } from "@hermes365/microsoft-graph";
import {
  CopilotChatBodySchema,
  CopilotRetrievalBodySchema,
  CopilotSearchBodySchema,
  CreateCalendarEventBodySchema,
  CreateTodoTaskBodySchema,
  ExternalItemUpsertBodySchema,
  FindMeetingTimesBodySchema,
  GetScheduleBodySchema,
  M365SearchBodySchema,
  MailReplyDraftBodySchema,
  PresencesBatchBodySchema,
  SharePointPublishBodySchema,
  TeamsActivityNotificationBodySchema,
  UpdatePlannerTaskDetailsBodySchema,
} from "@hermes365/contracts";
import { handleError, type ApiContext, type AuthenticatedRequest } from "./context.js";

export function registerM365Routes(app: Express, ctx: ApiContext): void {
  const {
    auditMutation,
    getGraphToken,
    auth: { oidOf, requireEntraAuth, requireCollaborator, requireOwner },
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

  // ── Microsoft Search API ──────────────────────────────────────────────────

  app.post("/api/v1/m365/search", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = M365SearchBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid M365 search payload", details: parsed.error.flatten() });
      return;
    }
    const graphToken = await getGraphToken(req, res);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      const result = await graph.searchM365(parsed.data);
      res.json(result);
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  // ── Outlook Mail Reading & Reply Drafts (draft-only) ──────────────────────

  app.get("/api/v1/m365/mail/inbox", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = await getGraphToken(req, res, ["Mail.Read"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      const top = req.query.top ? Number(req.query.top) : 15;
      const search = typeof req.query.q === "string" ? req.query.q : undefined;
      const unreadOnly = req.query.unreadOnly === "true";
      const result = await graph.listInboxMessages({
        top: Number.isFinite(top) ? top : 15,
        search,
        unreadOnly,
      });
      res.json(result);
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.get(
    "/api/v1/m365/mail/messages/:messageId",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const graphToken = await getGraphToken(req, res, ["Mail.Read"]);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        const message = await graph.readMessageAsUntrustedData(String(req.params.messageId));
        res.json(message);
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/m365/mail/messages/:messageId/reply-draft",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = MailReplyDraftBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid reply draft payload", details: parsed.error.flatten() });
        return;
      }
      const graphToken = await getGraphToken(req, res, ["Mail.ReadWrite"]);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        const draft = await graph.createReplyDraft(
          String(req.params.messageId),
          parsed.data.comment,
          Boolean(parsed.data.replyAll),
        );
        auditMutation(req, "outlook.reply_draft.create", String(req.params.messageId));
        res.status(201).json(draft);
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // ── Calendar Scheduling & Approval-Gated Creation ─────────────────────────

  app.post(
    "/api/v1/m365/calendar/find-meeting-times",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = FindMeetingTimesBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid findMeetingTimes payload", details: parsed.error.flatten() });
        return;
      }
      const graphToken = await getGraphToken(req, res, ["Calendars.Read.Shared"]);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        const suggestions = await graph.findMeetingTimes(parsed.data);
        res.json({ suggestions });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post("/api/v1/m365/calendar/schedule", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = GetScheduleBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid getSchedule payload", details: parsed.error.flatten() });
      return;
    }
    const graphToken = await getGraphToken(req, res, ["Calendars.Read"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      const schedules = await graph.getSchedule(
        parsed.data.schedules,
        parsed.data.startDateTime,
        parsed.data.endDateTime,
        parsed.data.timeZone,
      );
      res.json({ schedules });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.post(
    "/api/v1/m365/calendar/events",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = CreateCalendarEventBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid calendar event payload", details: parsed.error.flatten() });
        return;
      }
      if (!parsed.data.confirmed) {
        res.status(428).json({
          error: "Explicit confirmation is required before creating a calendar event (Standard Guardrails).",
          code: "CONFIRMATION_REQUIRED",
        });
        return;
      }
      const graphToken = await getGraphToken(req, res, ["Calendars.ReadWrite"]);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        const created = await graph.createCalendarEvent(parsed.data);
        auditMutation(req, "outlook.calendar_event.create", created.id || parsed.data.subject);
        res.status(201).json(created);
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // ── Planner Full Task & Details ───────────────────────────────────────────

  app.get("/api/v1/m365/planner/tasks/:taskId", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = await getGraphToken(req, res, ["Tasks.ReadWrite"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      res.json(await graph.getPlannerTask(String(req.params.taskId)));
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.patch(
    "/api/v1/m365/planner/tasks/:taskId/details",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = UpdatePlannerTaskDetailsBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid Planner task details payload", details: parsed.error.flatten() });
        return;
      }
      const graphToken = await getGraphToken(req, res, ["Tasks.ReadWrite"]);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        await graph.updatePlannerTaskDetails(String(req.params.taskId), parsed.data);
        auditMutation(req, "planner.task_details.update", String(req.params.taskId));
        res.json({ ok: true });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // ── SharePoint Versions & Lists ───────────────────────────────────────────

  app.get(
    "/api/v1/projects/:id/sharepoint/items/:itemId/versions",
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
        const versions = await graph.listDocumentVersions(project.sharepointSiteId, String(req.params.itemId));
        res.json({ versions });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/projects/:id/sharepoint/lists",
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
        const lists = await graph.listSiteLists(project.sharepointSiteId);
        res.json({ lists });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/projects/:id/sharepoint/lists/:listId/items",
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
        const items = await graph.listSiteListItems(project.sharepointSiteId, String(req.params.listId));
        res.json({ items });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // ── Microsoft To Do ───────────────────────────────────────────────────────

  app.get("/api/v1/m365/todo/lists", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = await getGraphToken(req, res, ["Tasks.ReadWrite"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      res.json({ lists: await graph.listTodoLists() });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.get(
    "/api/v1/m365/todo/lists/:listId/tasks",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const graphToken = await getGraphToken(req, res, ["Tasks.ReadWrite"]);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        res.json({ tasks: await graph.listTodoTasks(String(req.params.listId)) });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/m365/todo/lists/:listId/tasks",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = CreateTodoTaskBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid To Do task payload", details: parsed.error.flatten() });
        return;
      }
      const graphToken = await getGraphToken(req, res, ["Tasks.ReadWrite"]);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        const created = await graph.createTodoTask(String(req.params.listId), parsed.data);
        auditMutation(req, "todo.task.create", created.id);
        res.status(201).json(created);
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // ── People, Org, Presence & Insights ──────────────────────────────────────

  app.get("/api/v1/m365/people/relevant", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = await getGraphToken(req, res, ["People.Read"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      res.json({ people: await graph.listRelevantPeople(15) });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.get("/api/v1/m365/people/org", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = await getGraphToken(req, res, ["User.Read.All"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      const [manager, directReports] = await Promise.all([graph.getUserManager("me"), graph.listDirectReports("me")]);
      res.json({ manager, directReports });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.get("/api/v1/m365/presence/me", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = await getGraphToken(req, res, ["Presence.Read"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      res.json(await graph.getUserPresence("me"));
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.post("/api/v1/m365/presence/batch", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = PresencesBatchBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid presence batch payload", details: parsed.error.flatten() });
      return;
    }
    const graphToken = await getGraphToken(req, res, ["Presence.Read.All"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      res.json({ presences: await graph.getPresencesByUserId(parsed.data.userIds) });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.get("/api/v1/m365/insights/:kind", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const kind = String(req.params.kind);
    if (kind !== "trending" && kind !== "used" && kind !== "shared") {
      res.status(400).json({ error: "Insight kind must be 'trending', 'used', or 'shared'." });
      return;
    }
    const graphToken = await getGraphToken(req, res, ["Sites.Read.All"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      res.json({ insights: await graph.listInsights(kind) });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  // ── OneNote ───────────────────────────────────────────────────────────────

  app.get("/api/v1/m365/onenote/notebooks", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = await getGraphToken(req, res, ["Notes.Read"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      res.json({ notebooks: await graph.listOneNoteNotebooks() });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.get("/api/v1/m365/onenote/pages", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = await getGraphToken(req, res, ["Notes.Read"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      const sectionId = typeof req.query.sectionId === "string" ? req.query.sectionId : undefined;
      res.json({ pages: await graph.listOneNotePages(sectionId) });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.get("/api/v1/m365/onenote/pages/:pageId", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = await getGraphToken(req, res, ["Notes.Read"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      const content = await graph.readOneNotePageAsUntrustedData(String(req.params.pageId));
      res.json({ content });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  // ── Teams Channel & Chat Message Context ──────────────────────────────────

  app.get(
    "/api/v1/m365/teams/:teamId/channels/:channelId/messages",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const graphToken = await getGraphToken(req, res, ["ChannelMessage.Read.All"]);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        const messages = await graph.listChannelMessages(String(req.params.teamId), String(req.params.channelId));
        res.json({ messages });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get("/api/v1/m365/chats/:chatId/messages", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = await getGraphToken(req, res, ["Chat.Read"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      const messages = await graph.listChatMessages(String(req.params.chatId));
      res.json({ messages });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  // ── Microsoft 365 Copilot Graph APIs & Connectors ─────────────────────────

  app.post("/api/v1/m365/copilot/retrieval", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = CopilotRetrievalBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid Copilot retrieval payload", details: parsed.error.flatten() });
      return;
    }
    const graphToken = await getGraphToken(req, res, ["Files.Read.All"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      const hits = await graph.copilotRetrieval(parsed.data);
      res.json({ hits });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.post("/api/v1/m365/copilot/search", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = CopilotSearchBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid Copilot search payload", details: parsed.error.flatten() });
      return;
    }
    const graphToken = await getGraphToken(req, res, ["Files.Read.All"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      const hits = await graph.copilotSearch(parsed.data);
      res.json({ hits });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.post("/api/v1/m365/copilot/conversations", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = await getGraphToken(req, res);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      res.status(201).json(await graph.copilotCreateConversation());
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.post(
    "/api/v1/m365/copilot/conversations/:conversationId/chat",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = CopilotChatBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid Copilot chat payload", details: parsed.error.flatten() });
        return;
      }
      const graphToken = await getGraphToken(req, res);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        const reply = await graph.copilotChat(
          String(req.params.conversationId),
          parsed.data.message,
          parsed.data.additionalContext,
        );
        res.json(reply);
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get("/api/v1/m365/connectors", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = await getGraphToken(req, res, ["ExternalConnection.Read.All"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      res.json({ connections: await graph.listExternalConnections() });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.put(
    "/api/v1/m365/connectors/:connectionId/items",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = ExternalItemUpsertBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid external item payload", details: parsed.error.flatten() });
        return;
      }
      if (!parsed.data.confirmed) {
        res.status(428).json({
          error: "Explicit confirmation is required before indexing an external item into M365 Copilot Connectors.",
          code: "CONFIRMATION_REQUIRED",
        });
        return;
      }
      const graphToken = await getGraphToken(req, res, ["ExternalItem.ReadWrite.OwnedBy"]);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        await graph.upsertExternalItem({
          connectionId: String(req.params.connectionId),
          itemId: parsed.data.itemId,
          title: parsed.data.title,
          contentText: parsed.data.contentText,
          url: parsed.data.url,
          properties: parsed.data.properties,
        });
        auditMutation(req, "copilot_connector.item.upsert", `${req.params.connectionId}/${parsed.data.itemId}`);
        res.status(200).json({ ok: true });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );
}
