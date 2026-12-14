import { wrapUntrustedExternalContent } from "@hermes365/auth";

export class GraphTokenUnavailableError extends Error {
  readonly statusCode = 401;
  constructor(message = "Delegated Microsoft Graph token unavailable or expired; interactive re-authentication required.") {
    super(message);
    this.name = "GraphTokenUnavailableError";
  }
}

export class GraphApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly body?: string
  ) {
    super(message);
    this.name = "GraphApiError";
  }
}

export interface SharePointDriveItem {
  id: string;
  name: string;
  webUrl: string;
  isFolder: boolean;
  lastModifiedDateTime: string;
  size: number;
}

export interface PlannerMilestonePushInput {
  planId: string;
  bucketId: string;
  title: string;
  kanbanTaskId: string;
  dueDateTime?: string;
}

export interface PlannerTaskCreated {
  plannerTaskId: string;
  kanbanTaskId: string;
  title: string;
  direction: "one_way_kanban_to_planner";
}

export interface OutlookDraftInput {
  toRecipients: string[];
  subject: string;
  bodyText: string;
}

export interface OutlookDraftCreated {
  draftId: string;
  webLink: string | null;
  status: "draft_only_requires_approval_to_send";
}

export interface CalendarEventSummary {
  id: string;
  subject: string;
  start: string;
  end: string;
  untrustedFramedSummary: string;
}

export interface MicrosoftGraphClientOptions {
  accessToken: string;
  /** Optional explicit SharePoint siteId allowlist for least-privilege Sites.Selected enforcement */
  allowedSiteIds?: string[];
  graphBaseUrl?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Least-privilege Microsoft Graph v1.0 client for Hermes 365:
 * - SharePoint: scoped to explicitly allowed sites; retrieved content is untrusted-data framed.
 * - Planner: one-way push from Hermes Kanban (Hermes Kanban stays authoritative; no sync loops).
 * - Outlook/Calendar: read context (untrusted-framed) + draft-only creation (never auto-sends).
 */
export class MicrosoftGraphClient {
  private readonly baseUrl: string;
  private readonly accessToken: string;
  private readonly allowedSiteIds: Set<string> | null;
  private readonly fetchImpl: typeof fetch;

  constructor(options: MicrosoftGraphClientOptions) {
    if (!options.accessToken.trim()) {
      throw new GraphTokenUnavailableError();
    }
    this.accessToken = options.accessToken.trim();
    this.baseUrl = (options.graphBaseUrl ?? "https://graph.microsoft.com/v1.0").replace(/\/+$/, "");
    this.allowedSiteIds = options.allowedSiteIds
      ? new Set(options.allowedSiteIds.map((s) => s.trim()).filter(Boolean))
      : null;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private assertSiteAllowed(siteId: string): void {
    if (this.allowedSiteIds && !this.allowedSiteIds.has(siteId)) {
      throw new GraphApiError(
        `Access denied: SharePoint site ${siteId} is not bound to this authorized project.`,
        403
      );
    }
  }

  private async graphFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.accessToken}`);
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });

    if (res.status === 401) {
      throw new GraphTokenUnavailableError("Microsoft Graph rejected token (expired or missing consent).");
    }
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new GraphApiError(`Graph ${init.method ?? "GET"} ${path} failed (${res.status})`, res.status, errBody);
    }
    return (await res.json()) as T;
  }

  async listSiteDocuments(siteId: string): Promise<SharePointDriveItem[]> {
    this.assertSiteAllowed(siteId);
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(
      `/sites/${encodeURIComponent(siteId)}/drive/root/children?$select=id,name,webUrl,folder,lastModifiedDateTime,size`
    );

    return (data.value ?? []).map((item) => ({
      id: String(item.id ?? ""),
      name: String(item.name ?? ""),
      webUrl: String(item.webUrl ?? ""),
      isFolder: Boolean(item.folder),
      lastModifiedDateTime: String(item.lastModifiedDateTime ?? ""),
      size: Number(item.size ?? 0),
    }));
  }

  /**
   * Reads a text/markdown SharePoint document and wraps it in untrusted-data framing
   * to prevent indirect prompt injection.
   */
  async readDocumentAsUntrustedData(siteId: string, itemId: string): Promise<string> {
    this.assertSiteAllowed(siteId);
    const res = await this.fetchImpl(
      `${this.baseUrl}/sites/${encodeURIComponent(siteId)}/drive/items/${encodeURIComponent(itemId)}/content`,
      { headers: { Authorization: `Bearer ${this.accessToken}` } }
    );
    if (res.status === 401) throw new GraphTokenUnavailableError();
    if (!res.ok) throw new GraphApiError(`Failed to read SharePoint item ${itemId}`, res.status);
    const text = await res.text();
    return wrapUntrustedExternalContent(`sharepoint:${siteId}:${itemId}`, text);
  }

  /**
   * One-way push from Hermes Kanban -> Microsoft Planner.
   * Hermes Kanban remains authoritative; Planner updates are never polled back into Kanban.
   */
  async pushKanbanMilestoneToPlanner(
    input: PlannerMilestonePushInput
  ): Promise<PlannerTaskCreated> {
    const created = await this.graphFetch<{ id: string; title: string }>(`/planner/tasks`, {
      method: "POST",
      body: JSON.stringify({
        planId: input.planId,
        bucketId: input.bucketId,
        title: `[Hermes ${input.kanbanTaskId}] ${input.title}`,
        dueDateTime: input.dueDateTime,
      }),
    });

    return {
      plannerTaskId: created.id,
      kanbanTaskId: input.kanbanTaskId,
      title: created.title,
      direction: "one_way_kanban_to_planner",
    };
  }

  async listUpcomingCalendarEvents(top = 10): Promise<CalendarEventSummary[]> {
    const safeTop = Math.max(1, Math.min(top, 25));
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(
      `/me/events?$top=${safeTop}&$select=id,subject,start,end`
    );

    return (data.value ?? []).map((ev) => {
      const subject = String(ev.subject ?? "(No subject)");
      const start = String((ev.start as Record<string, unknown> | undefined)?.dateTime ?? "");
      const end = String((ev.end as Record<string, unknown> | undefined)?.dateTime ?? "");
      return {
        id: String(ev.id ?? ""),
        subject,
        start,
        end,
        untrustedFramedSummary: wrapUntrustedExternalContent(
          `outlook-calendar:${ev.id ?? "event"}`,
          `${subject} (${start} - ${end})`
        ),
      };
    });
  }

  /**
   * Draft-only Outlook message creation (POST /me/messages).
   * Explicitly NEVER calls /sendMail so sending always requires human approval.
   */
  async createEmailDraft(input: OutlookDraftInput): Promise<OutlookDraftCreated> {
    const draft = await this.graphFetch<{ id: string; webLink?: string }>(`/me/messages`, {
      method: "POST",
      body: JSON.stringify({
        subject: input.subject,
        body: { contentType: "Text", content: input.bodyText },
        toRecipients: input.toRecipients.map((address) => ({
          emailAddress: { address },
        })),
      }),
    });

    return {
      draftId: draft.id,
      webLink: draft.webLink ?? null,
      status: "draft_only_requires_approval_to_send",
    };
  }

  async searchSharePointSites(
    query: string
  ): Promise<Array<{ id: string; displayName: string; webUrl: string }>> {
    const q = query.trim() || "*";
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(
      `/sites?search=${encodeURIComponent(q)}&$select=id,displayName,webUrl`
    );
    return (data.value ?? []).map((s) => ({
      id: String(s.id ?? ""),
      displayName: String(s.displayName ?? s.name ?? ""),
      webUrl: String(s.webUrl ?? ""),
    }));
  }

  async createSharePointDocument(
    siteId: string,
    relativePath: string,
    content: string
  ): Promise<{ id: string; name: string; webUrl: string }> {
    this.assertSiteAllowed(siteId);
    if (relativePath.includes("..") || relativePath.startsWith("/")) {
      throw new GraphApiError("Unsafe SharePoint document path rejected.", 400);
    }
    const res = await this.fetchImpl(
      `${this.baseUrl}/sites/${encodeURIComponent(siteId)}/drive/root:/${encodeURI(relativePath)}:/content`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          "Content-Type": "text/plain; charset=utf-8",
        },
        body: content,
      }
    );
    if (res.status === 401) throw new GraphTokenUnavailableError();
    if (!res.ok) throw new GraphApiError(`Failed to write SharePoint document (${res.status})`, res.status);
    const created = (await res.json()) as Record<string, unknown>;
    return {
      id: String(created.id ?? ""),
      name: String(created.name ?? relativePath),
      webUrl: String(created.webUrl ?? ""),
    };
  }

  async listPlannerPlans(): Promise<Array<{ id: string; title: string }>> {
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(
      `/me/planner/plans?$select=id,title`
    );
    return (data.value ?? []).map((p) => ({
      id: String(p.id ?? ""),
      title: String(p.title ?? ""),
    }));
  }

  async listPlannerBuckets(planId: string): Promise<Array<{ id: string; name: string }>> {
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(
      `/planner/plans/${encodeURIComponent(planId)}/buckets?$select=id,name`
    );
    return (data.value ?? []).map((b) => ({
      id: String(b.id ?? ""),
      name: String(b.name ?? ""),
    }));
  }

  async sendTeamsActivityNotification(params: {
    userId: string;
    topicValue: string;
    previewText: string;
    webUrl: string;
  }): Promise<void> {
    await this.graphFetch(`/users/${encodeURIComponent(params.userId)}/teamwork/sendActivityNotification`, {
      method: "POST",
      body: JSON.stringify({
        topic: {
          source: "text",
          value: params.topicValue,
          webUrl: params.webUrl,
        },
        activityType: "taskCreated",
        previewText: { content: params.previewText },
        templateParameters: [],
      }),
    });
  }
}
