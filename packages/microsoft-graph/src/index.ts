import { wrapUntrustedExternalContent } from "@hermes365/auth";
import type {
  CalendarAttendeeSummary,
  CalendarEventCreated,
  CalendarEventCreateInput,
  CopilotChatResponse,
  CopilotConversationSummary,
  CopilotRetrievalHit,
  CopilotRetrievalInput,
  CopilotSearchInput,
  ExternalConnectionSummary,
  ExternalItemUpsertInput,
  FindMeetingTimesInput,
  GraphBatchRequestItem,
  GraphBatchResponseItem,
  GraphDeltaResult,
  GraphInsightSummary,
  GraphSubscriptionInput,
  GraphSubscriptionSummary,
  MailMessageDetail,
  MailMessageSummary,
  MeetingAiInsightSummary,
  MeetingTimeSuggestion,
  MeetingTranscriptSummary,
  OneNoteNotebookSummary,
  OneNotePageSummary,
  OnlineMeetingSummary,
  PlannerTaskDetailsUpdateInput,
  PlannerTaskFull,
  RelevantPersonSummary,
  ScheduleItemSummary,
  SearchHitSummary,
  SearchQueryInput,
  SearchQueryResult,
  SharePointListItemSummary,
  SharePointListSummary,
  SharePointUploadSessionResult,
  SharePointVersionSummary,
  TeamsMessageContextSummary,
  TodoListSummary,
  TodoTaskSummary,
  UserPresenceSummary,
} from "./types.js";

export * from "./types.js";
export * from "./workiq.js";

export class GraphTokenUnavailableError extends Error {
  readonly statusCode = 401;
  constructor(
    message = "Delegated Microsoft Graph token unavailable or expired; interactive re-authentication required.",
  ) {
    super(message);
    this.name = "GraphTokenUnavailableError";
  }
}

export class GraphApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly body?: string,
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
  assigneeIds?: string[];
  appliedCategories?: string[];
  details?: PlannerTaskDetailsUpdateInput;
}

export interface PlannerTaskCreated {
  plannerTaskId: string;
  kanbanTaskId: string;
  title: string;
  direction: "one_way_kanban_to_planner";
}

export interface OutlookDraftAttachment {
  name: string;
  contentType: string;
  contentBytesBase64: string;
}

export interface OutlookDraftInput {
  toRecipients: string[];
  ccRecipients?: string[];
  bccRecipients?: string[];
  subject: string;
  bodyText: string;
  contentType?: "Text" | "HTML";
  attachments?: OutlookDraftAttachment[];
}

export interface OutlookDraftCreated {
  draftId: string;
  webLink: string | null;
  status: "draft_only_requires_approval_to_send";
}

export interface SendActivityNotificationAsAppParams {
  userId: string;
  topicValue: string;
  previewText: string;
  webUrl: string;
  /**
   * App-only OAuth2 access token (client_credentials grant for scope
   * `https://graph.microsoft.com/.default`) carrying the application
   * permission `TeamsActivity.Send.User` (resource-specific consent,
   * least privileged) or `TeamsActivity.Send` (admin-consented).
   * A delegated user token is NOT valid for this variant.
   */
  accessToken: string;
  /** Activity type declared in the Teams app manifest. Defaults to "taskCreated". */
  activityType?: string;
  templateParameters?: Array<{ name: string; value: string }>;
}

export interface CalendarEventSummary {
  id: string;
  subject: string;
  start: string;
  end: string;
  webLink?: string;
  location?: string;
  isAllDay?: boolean;
  joinUrl?: string;
  bodyPreview?: string;
  attendees?: CalendarAttendeeSummary[];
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
      throw new GraphApiError(`Access denied: SharePoint site ${siteId} is not bound to this authorized project.`, 403);
    }
  }

  private async graphFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.accessToken}`);
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    // @odata.nextLink values are absolute URLs already carrying the base.
    const url = /^https?:\/\//i.test(path) ? path : `${this.baseUrl}${path}`;
    const method = (init.method ?? "GET").toUpperCase();
    // GETs get a bounded 429 retry honoring Retry-After (throttled reads are
    // common and succeed on retry). Writes never blind-retry: a retried POST
    // could duplicate-create, since callers' own claims/idempotency handle that.
    const maxAttempts = method === "GET" ? 3 : 1;
    for (let attempt = 1; ; attempt++) {
      const res = await this.fetchImpl(url, {
        ...init,
        headers,
        signal: init.signal ?? AbortSignal.timeout(15_000),
      });

      if (res.status === 401) {
        throw new GraphTokenUnavailableError("Microsoft Graph rejected token (expired or missing consent).");
      }
      if (res.status === 429 && attempt < maxAttempts) {
        const retryAfter = res.headers.get("Retry-After");
        const seconds = retryAfter ? Number(retryAfter) : Number.NaN;
        const waitMs = Number.isFinite(seconds)
          ? Math.min(Math.max(seconds, 0) * 1000, 5_000)
          : Math.min(500 * 2 ** (attempt - 1), 5_000);
        await res.body?.cancel().catch(() => undefined);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw new GraphApiError(`Graph ${method} ${path} failed (${res.status})`, res.status, errBody);
      }
      // 204 No Content (e.g. sendActivityNotification) has no JSON body to parse.
      if (res.status === 204) return undefined as T;
      return (await res.json()) as T;
    }
  }

  /**
   * Follows @odata.nextLink across pages (bounded: 10 pages / 1000 items).
   * Without this, list endpoints silently presented page 1 as complete.
   */
  private async graphFetchAll(path: string): Promise<{ items: Array<Record<string, unknown>>; truncated: boolean }> {
    const items: Array<Record<string, unknown>> = [];
    let next: string | null = path;
    let pages = 0;
    while (next && pages < 10 && items.length < 1000) {
      const data: { value?: Array<Record<string, unknown>>; "@odata.nextLink"?: unknown } = await this.graphFetch<{
        value?: Array<Record<string, unknown>>;
        "@odata.nextLink"?: unknown;
      }>(next);
      items.push(...(data.value ?? []));
      const candidate = typeof data["@odata.nextLink"] === "string" ? data["@odata.nextLink"] : null;
      // Defense in depth: only follow nextLinks on the configured Graph
      // origin, since the Authorization header must never be sent elsewhere.
      if (candidate && new URL(candidate).origin !== new URL(this.baseUrl).origin) {
        console.warn(
          JSON.stringify({
            level: "warn",
            event: "graph.nextlink_origin_rejected",
            path,
            candidateOrigin: new URL(candidate).origin,
          }),
        );
        next = null;
      } else {
        next = candidate;
      }
      pages++;
    }
    if (next) {
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "graph.list_truncated",
          path,
          items: items.length,
          pages,
        }),
      );
    }
    return { items, truncated: next !== null };
  }

  /**
   * GET fetch with the same bounded 429 retry as graphFetch (honours
   * Retry-After, capped). For direct-fetch GET paths that stream bodies or
   * need raw headers (document content, planner ETag read). Writes must NOT
   * use this — a retried POST/PATCH could duplicate-create.
   */
  private async fetchGetWithRetry(url: string, init: RequestInit = {}): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      const res = await this.fetchImpl(url, {
        ...init,
        signal: init.signal ?? AbortSignal.timeout(15_000),
      });
      if (res.status !== 429 || attempt >= 3) return res;
      const retryAfter = res.headers.get("Retry-After");
      const seconds = retryAfter ? Number(retryAfter) : Number.NaN;
      const waitMs = Number.isFinite(seconds)
        ? Math.min(Math.max(seconds, 0) * 1000, 5_000)
        : Math.min(500 * 2 ** (attempt - 1), 5_000);
      await res.body?.cancel().catch(() => undefined);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }

  async listSiteDocuments(
    siteId: string,
    folderItemId?: string,
  ): Promise<{ items: SharePointDriveItem[]; truncated: boolean }> {
    this.assertSiteAllowed(siteId);
    const parent = folderItemId
      ? `/sites/${encodeURIComponent(siteId)}/drive/items/${encodeURIComponent(folderItemId)}/children`
      : `/sites/${encodeURIComponent(siteId)}/drive/root/children`;
    const { items, truncated } = await this.graphFetchAll(
      `${parent}?$select=id,name,webUrl,folder,lastModifiedDateTime,size`,
    );

    return {
      truncated,
      items: items.map((item) => ({
        id: String(item.id ?? ""),
        name: String(item.name ?? ""),
        webUrl: String(item.webUrl ?? ""),
        isFolder: Boolean(item.folder),
        lastModifiedDateTime: String(item.lastModifiedDateTime ?? ""),
        size: Number(item.size ?? 0),
      })),
    };
  }

  /**
   * Reads a text/markdown SharePoint document and wraps it in untrusted-data framing
   * to prevent indirect prompt injection.
   */
  async readDocumentAsUntrustedData(siteId: string, itemId: string): Promise<string> {
    this.assertSiteAllowed(siteId);
    const res = await this.fetchGetWithRetry(
      `${this.baseUrl}/sites/${encodeURIComponent(siteId)}/drive/items/${encodeURIComponent(itemId)}/content`,
      {
        headers: { Authorization: `Bearer ${this.accessToken}` },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (res.status === 401) throw new GraphTokenUnavailableError();
    if (!res.ok) throw new GraphApiError(`Failed to read SharePoint item ${itemId}`, res.status);
    const MAX_BYTES = 2 * 1024 * 1024;
    let text: string;
    if (res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const chunks: string[] = [];
      let total = 0;
      let truncated = false;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_BYTES) {
          truncated = true;
          await reader.cancel().catch(() => undefined);
          break;
        }
        chunks.push(decoder.decode(value, { stream: true }));
      }
      text = chunks.join("") + (truncated ? "\n[TRUNCATED: document exceeded the 2 MiB read cap]" : "");
    } else {
      text = await res.text();
    }
    return wrapUntrustedExternalContent(`sharepoint:${siteId}:${itemId}`, text);
  }

  /**
   * One-way push from Hermes Kanban -> Microsoft Planner.
   * Hermes Kanban remains authoritative; Planner updates are never polled back into Kanban.
   */
  async pushKanbanMilestoneToPlanner(input: PlannerMilestonePushInput): Promise<PlannerTaskCreated> {
    const payload: Record<string, unknown> = {
      planId: input.planId,
      bucketId: input.bucketId,
      title: `[Hermes ${input.kanbanTaskId}] ${input.title}`,
      ...(input.dueDateTime ? { dueDateTime: input.dueDateTime } : {}),
    };
    if (input.assigneeIds && input.assigneeIds.length > 0) {
      payload.assignments = Object.fromEntries(
        input.assigneeIds.map((uid) => [uid, { "@odata.type": "#microsoft.graph.plannerAssignment", orderHint: " !" }]),
      );
    }
    if (input.appliedCategories && input.appliedCategories.length > 0) {
      payload.appliedCategories = Object.fromEntries(input.appliedCategories.map((c) => [c, true]));
    }
    const created = await this.graphFetch<{ id: string; title: string }>(`/planner/tasks`, {
      method: "POST",
      body: JSON.stringify(payload),
    });

    if (input.details) {
      await this.updatePlannerTaskDetails(created.id, input.details);
    }

    return {
      plannerTaskId: created.id,
      kanbanTaskId: input.kanbanTaskId,
      title: created.title,
      direction: "one_way_kanban_to_planner",
    };
  }

  async listUpcomingCalendarEvents(top = 10): Promise<{ items: CalendarEventSummary[]; truncated: boolean }> {
    const safeTop = Math.max(1, Math.min(top, 25));
    // calendarView (not /me/events): /me/events has no time window and
    // returned long-past events live, which the UI labeled "upcoming".
    // A forward 30-day window ordered by start matches the name. Request
    // one extra row so a full page reports truncation instead of silently
    // presenting page 1 as the whole window.
    const windowStart = new Date();
    const windowEnd = new Date(windowStart.getTime() + 30 * 24 * 60 * 60 * 1000);
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(
      `/me/calendarview?startDateTime=${encodeURIComponent(windowStart.toISOString())}&endDateTime=${encodeURIComponent(
        windowEnd.toISOString(),
      )}&$top=${safeTop + 1}&$orderby=start/dateTime&$select=id,subject,start,end,webLink,location,isAllDay,onlineMeeting,bodyPreview,attendees`,
    );

    const raw = data.value ?? [];
    const truncated = raw.length > safeTop;
    const items = raw.slice(0, safeTop).map((ev) => {
      const subject = String(ev.subject ?? "(No subject)");
      const start = String((ev.start as Record<string, unknown> | undefined)?.dateTime ?? "");
      const end = String((ev.end as Record<string, unknown> | undefined)?.dateTime ?? "");
      const webLink = typeof ev.webLink === "string" && ev.webLink ? ev.webLink : undefined;
      const locationObj = ev.location as Record<string, unknown> | undefined;
      const location =
        typeof locationObj?.displayName === "string" && locationObj.displayName ? locationObj.displayName : undefined;
      const isAllDay = typeof ev.isAllDay === "boolean" ? ev.isAllDay : undefined;
      const onlineMeeting = ev.onlineMeeting as Record<string, unknown> | undefined;
      const joinUrl =
        typeof onlineMeeting?.joinUrl === "string" && onlineMeeting.joinUrl ? onlineMeeting.joinUrl : undefined;
      const bodyPreview = typeof ev.bodyPreview === "string" && ev.bodyPreview ? ev.bodyPreview : undefined;
      const attendees = Array.isArray(ev.attendees)
        ? (ev.attendees as Array<Record<string, unknown>>).map((a) => {
            const ea = (a.emailAddress as Record<string, unknown> | undefined) ?? {};
            const st = (a.status as Record<string, unknown> | undefined) ?? {};
            return {
              name: String(ea.name ?? ""),
              address: String(ea.address ?? ""),
              responseStatus: String(st.response ?? "none"),
            };
          })
        : undefined;
      return {
        id: String(ev.id ?? ""),
        subject,
        start,
        end,
        ...(webLink ? { webLink } : {}),
        ...(location ? { location } : {}),
        ...(isAllDay !== undefined ? { isAllDay } : {}),
        ...(joinUrl ? { joinUrl } : {}),
        ...(bodyPreview ? { bodyPreview } : {}),
        ...(attendees && attendees.length > 0 ? { attendees } : {}),
        untrustedFramedSummary: wrapUntrustedExternalContent(
          `outlook-calendar:${ev.id ?? "event"}`,
          `${subject} (${start} - ${end})${location ? ` @ ${location}` : ""}${bodyPreview ? `\n${bodyPreview}` : ""}`,
        ),
      };
    });
    return { items, truncated };
  }

  /**
   * Draft-only Outlook message creation (POST /me/messages).
   * Explicitly NEVER calls /sendMail so sending always requires human approval.
   */
  async createEmailDraft(input: OutlookDraftInput): Promise<OutlookDraftCreated> {
    const body: Record<string, unknown> = {
      subject: input.subject,
      body: { contentType: input.contentType ?? "Text", content: input.bodyText },
      toRecipients: input.toRecipients.map((address) => ({
        emailAddress: { address },
      })),
    };
    if (input.ccRecipients && input.ccRecipients.length > 0) {
      body.ccRecipients = input.ccRecipients.map((address) => ({ emailAddress: { address } }));
    }
    if (input.bccRecipients && input.bccRecipients.length > 0) {
      body.bccRecipients = input.bccRecipients.map((address) => ({ emailAddress: { address } }));
    }
    if (input.attachments && input.attachments.length > 0) {
      body.attachments = input.attachments.map((att) => ({
        "@odata.type": "#microsoft.graph.fileAttachment",
        name: att.name,
        contentType: att.contentType,
        contentBytes: att.contentBytesBase64,
      }));
    }
    const draft = await this.graphFetch<{ id: string; webLink?: string }>(`/me/messages`, {
      method: "POST",
      body: JSON.stringify(body),
    });

    return {
      draftId: draft.id,
      webLink: draft.webLink ?? null,
      status: "draft_only_requires_approval_to_send",
    };
  }

  async searchSharePointSites(
    query: string,
  ): Promise<{ items: Array<{ id: string; displayName: string; webUrl: string }>; truncated: boolean }> {
    const q = query.trim() || "*";
    const { items, truncated } = await this.graphFetchAll(
      `/sites?search=${encodeURIComponent(q)}&$select=id,displayName,webUrl`,
    );
    return {
      truncated,
      items: items.map((s) => ({
        id: String(s.id ?? ""),
        displayName: String(s.displayName ?? s.name ?? ""),
        webUrl: String(s.webUrl ?? ""),
      })),
    };
  }

  /**
   * People picker search for principal grants: prefix match on displayName
   * or mail. Empty query returns [] (never enumerates the directory).
   */
  async searchUsers(
    query: string,
  ): Promise<Array<{ id: string; displayName: string; mail: string; userPrincipalName: string }>> {
    const q = query.trim().replace(/'/g, "''");
    if (!q) return [];
    const filter = encodeURIComponent(`startswith(displayName,'${q}') or startswith(mail,'${q}')`);
    const { items } = await this.graphFetchAll(
      `/users?$filter=${filter}&$select=id,displayName,mail,userPrincipalName`,
    );
    return items.slice(0, 8).map((u) => ({
      id: String(u.id ?? ""),
      displayName: String(u.displayName ?? ""),
      mail: String(u.mail ?? ""),
      userPrincipalName: String(u.userPrincipalName ?? ""),
    }));
  }

  async createSharePointDocument(
    siteId: string,
    relativePath: string,
    content: string,
  ): Promise<{ id: string; name: string; webUrl: string }> {
    this.assertSiteAllowed(siteId);
    if (
      relativePath.includes("..") ||
      relativePath.startsWith("/") ||
      relativePath.includes("\\") ||
      /%2f|%5c/i.test(relativePath)
    ) {
      throw new GraphApiError("Unsafe SharePoint document path rejected.", 400);
    }
    // Per-segment encoding: encodeURI leaves `#`/`?` intact, truncating or
    // reinterpreting paths like `Q3#final.md`. The validator above already
    // rejected traversal segments.
    const encodedPath = relativePath.split("/").map(encodeURIComponent).join("/");
    const res = await this.fetchImpl(
      `${this.baseUrl}/sites/${encodeURIComponent(siteId)}/drive/root:/${encodedPath}:/content`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          "Content-Type": "text/plain; charset=utf-8",
        },
        body: content,
        signal: AbortSignal.timeout(15_000),
      },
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

  async listPlannerPlans(): Promise<{ items: Array<{ id: string; title: string }>; truncated: boolean }> {
    const { items, truncated } = await this.graphFetchAll(`/me/planner/plans?$select=id,title`);
    return {
      truncated,
      items: items.map((p) => ({
        id: String(p.id ?? ""),
        title: String(p.title ?? ""),
      })),
    };
  }

  async listPlannerBuckets(
    planId: string,
  ): Promise<{ items: Array<{ id: string; name: string }>; truncated: boolean }> {
    const { items, truncated } = await this.graphFetchAll(
      `/planner/plans/${encodeURIComponent(planId)}/buckets?$select=id,name`,
    );
    return {
      truncated,
      items: items.map((b) => ({
        id: String(b.id ?? ""),
        name: String(b.name ?? ""),
      })),
    };
  }

  async sendTeamsActivityNotification(params: {
    userId: string;
    topicValue: string;
    previewText: string;
    webUrl: string;
    activityType?: string;
    templateParameters?: Array<{ name: string; value: string }>;
  }): Promise<void> {
    await this.graphFetch(`/users/${encodeURIComponent(params.userId)}/teamwork/sendActivityNotification`, {
      method: "POST",
      body: JSON.stringify({
        topic: {
          source: "text",
          value: params.topicValue,
          webUrl: params.webUrl,
        },
        activityType: params.activityType ?? "taskCreated",
        previewText: { content: params.previewText },
        templateParameters: params.templateParameters ?? [],
      }),
    });
  }

  /**
   * Server-side (application-permission) variant of sendActivityNotification.
   *
   * Microsoft Graph documents `POST /users/{userId}/teamwork/sendActivityNotification`
   * with Application permissions `TeamsActivity.Send.User` (least privileged,
   * resource-specific consent) and `TeamsActivity.Send` (admin consent):
   * https://learn.microsoft.com/graph/api/userteamwork-sendactivitynotification
   * and the permissions reference entry for TeamsActivity.Send (application
   * identifier a267235f-af13-44dc-8385-c1dc93023186, "without a signed in user").
   *
   * The caller supplies an app-only client_credentials token (the services
   * layer owns acquisition/caching, mirroring BotFrameworkProactiveSender);
   * this client's delegated constructor token is deliberately not used.
   * The endpoint returns 204 No Content on success.
   */
  async sendActivityNotificationAsApp(params: SendActivityNotificationAsAppParams): Promise<void> {
    const appToken = params.accessToken?.trim();
    if (!appToken) {
      throw new GraphTokenUnavailableError(
        "Application Microsoft Graph token unavailable; acquire an app-only client_credentials token with TeamsActivity.Send.User or TeamsActivity.Send granted.",
      );
    }
    if (!params.userId.trim()) {
      throw new GraphApiError("sendActivityNotificationAsApp requires a non-empty userId.", 400);
    }
    const res = await this.fetchImpl(
      `${this.baseUrl}/users/${encodeURIComponent(params.userId)}/teamwork/sendActivityNotification`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${appToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          topic: {
            source: "text",
            value: params.topicValue,
            webUrl: params.webUrl,
          },
          activityType: params.activityType ?? "taskCreated",
          previewText: { content: params.previewText },
          templateParameters: params.templateParameters ?? [],
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (res.status === 401 || res.status === 403) {
      const errBody = await res.text().catch(() => "");
      throw new GraphApiError(
        `Graph POST sendActivityNotification (application) failed (${res.status}); verify the app permission TeamsActivity.Send.User (resource-specific consent) or TeamsActivity.Send (admin consent) is granted.`,
        res.status,
        errBody,
      );
    }
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new GraphApiError(
        `Graph POST sendActivityNotification (application) failed (${res.status})`,
        res.status,
        errBody,
      );
    }
    // Success is 204 No Content per the API contract; tolerate a JSON/empty 200 too.
  }

  /**
   * Updates an existing Planner task title/due date (re-push path).
   * Requires the current ETag, fetched fresh from Graph.
   */
  async updatePlannerTask(
    taskId: string,
    input: {
      kanbanTaskId: string;
      title: string;
      dueDateTime?: string;
      percentComplete?: number;
      assigneeIds?: string[];
      appliedCategories?: string[];
      details?: PlannerTaskDetailsUpdateInput;
    },
  ): Promise<PlannerTaskCreated> {
    const current = await this.fetchGetWithRetry(`${this.baseUrl}/planner/tasks/${encodeURIComponent(taskId)}`, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (current.status === 401) {
      throw new GraphTokenUnavailableError("Microsoft Graph rejected token (expired or missing consent).");
    }
    if (!current.ok) {
      throw new GraphApiError(`Graph GET planner task failed (${current.status})`, current.status);
    }
    const etag = current.headers.get("etag") ?? current.headers.get("@odata.etag");
    if (!etag) {
      throw new GraphApiError(
        "Graph planner task response missing ETag; refusing update without optimistic concurrency",
        502,
      );
    }
    const body: Record<string, unknown> = {
      title: `[Hermes ${input.kanbanTaskId}] ${input.title}`,
    };
    if (input.dueDateTime) body.dueDateTime = input.dueDateTime;
    if (input.percentComplete !== undefined) {
      body.percentComplete = Math.max(0, Math.min(100, Math.round(input.percentComplete)));
    }
    if (input.assigneeIds) {
      body.assignments = Object.fromEntries(
        input.assigneeIds.map((uid) => [uid, { "@odata.type": "#microsoft.graph.plannerAssignment", orderHint: " !" }]),
      );
    }
    if (input.appliedCategories) {
      body.appliedCategories = Object.fromEntries(input.appliedCategories.map((c) => [c, true]));
    }
    const res = await this.fetchImpl(`${this.baseUrl}/planner/tasks/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "Content-Type": "application/json",
        "If-Match": etag,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401) {
      throw new GraphTokenUnavailableError("Microsoft Graph rejected token (expired or missing consent).");
    }
    if (res.status === 412) {
      throw new GraphApiError("Graph planner task changed since it was read (ETag mismatch); retry the push", 409);
    }
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new GraphApiError(`Graph PATCH planner task failed (${res.status})`, res.status, errBody);
    }
    if (input.details) {
      await this.updatePlannerTaskDetails(taskId, input.details);
    }
    return {
      plannerTaskId: taskId,
      kanbanTaskId: input.kanbanTaskId,
      title: body.title as string,
      direction: "one_way_kanban_to_planner",
    };
  }

  async getPlannerTask(taskId: string): Promise<PlannerTaskFull> {
    const data = await this.graphFetch<Record<string, unknown>>(`/planner/tasks/${encodeURIComponent(taskId)}`);
    const assignments = (data.assignments as Record<string, unknown> | undefined) ?? {};
    const categories = (data.appliedCategories as Record<string, unknown> | undefined) ?? {};
    return {
      id: String(data.id ?? taskId),
      planId: String(data.planId ?? ""),
      bucketId: String(data.bucketId ?? ""),
      title: String(data.title ?? ""),
      percentComplete: Number(data.percentComplete ?? 0),
      dueDateTime: typeof data.dueDateTime === "string" ? data.dueDateTime : null,
      assigneeIds: Object.keys(assignments),
      appliedCategories: Object.keys(categories).filter((k) => Boolean(categories[k])),
    };
  }

  async updatePlannerTaskDetails(taskId: string, details: PlannerTaskDetailsUpdateInput): Promise<void> {
    const detailsUrl = `${this.baseUrl}/planner/tasks/${encodeURIComponent(taskId)}/details`;
    const current = await this.fetchGetWithRetry(detailsUrl, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (current.status === 401) throw new GraphTokenUnavailableError();
    if (!current.ok)
      throw new GraphApiError(`Graph GET planner task details failed (${current.status})`, current.status);
    const etag = current.headers.get("etag") ?? current.headers.get("@odata.etag");
    if (!etag) {
      throw new GraphApiError("Graph planner task details missing ETag; refusing update", 502);
    }
    const patchBody: Record<string, unknown> = {};
    if (details.description !== undefined) patchBody.description = details.description;
    if (details.checklist) {
      patchBody.checklist = Object.fromEntries(
        details.checklist.map((item) => [
          item.id,
          {
            "@odata.type": "#microsoft.graph.plannerChecklistItem",
            title: item.title,
            isChecked: Boolean(item.isChecked),
          },
        ]),
      );
    }
    if (details.references) {
      patchBody.references = Object.fromEntries(
        details.references.map((ref) => [
          encodeURIComponent(ref.url).replace(/\./g, "%2E"),
          {
            "@odata.type": "#microsoft.graph.plannerExternalReference",
            alias: ref.alias,
            type: ref.type ?? "Other",
          },
        ]),
      );
    }
    const res = await this.fetchImpl(detailsUrl, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "Content-Type": "application/json",
        "If-Match": etag,
      },
      body: JSON.stringify(patchBody),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401) throw new GraphTokenUnavailableError();
    if (res.status === 412) throw new GraphApiError("Planner task details ETag mismatch; retry update", 409);
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new GraphApiError(`Graph PATCH planner task details failed (${res.status})`, res.status, errBody);
    }
  }

  // ── Microsoft Search API (POST /search/query) ─────────────────────────────

  async searchM365(input: SearchQueryInput): Promise<SearchQueryResult> {
    const entityTypes =
      input.entityTypes && input.entityTypes.length > 0 ? input.entityTypes : ["driveItem", "message"];
    const size = Math.max(1, Math.min(input.size ?? 15, 50));
    const from = Math.max(0, input.from ?? 0);
    const data = await this.graphFetch<{ value?: Array<{ hitsContainers?: Array<Record<string, unknown>> }> }>(
      `/search/query`,
      {
        method: "POST",
        body: JSON.stringify({
          requests: [
            {
              entityTypes,
              query: { queryString: input.query },
              from,
              size,
            },
          ],
        }),
      },
    );
    const container = data.value?.[0]?.hitsContainers?.[0] ?? {};
    const rawHits = Array.isArray(container.hits) ? (container.hits as Array<Record<string, unknown>>) : [];
    const hits: SearchHitSummary[] = rawHits.map((h, idx) => {
      const resource = (h.resource as Record<string, unknown> | undefined) ?? {};
      const hitId = String(h.hitId ?? resource.id ?? `hit-${idx}`);
      const title = String(resource.name ?? resource.subject ?? resource.displayName ?? "(Untitled)");
      const summary = String(h.summary ?? resource.bodyPreview ?? "");
      const webUrl =
        typeof resource.webUrl === "string"
          ? resource.webUrl
          : typeof resource.webLink === "string"
            ? resource.webLink
            : null;
      const entityType = String(resource["@odata.type"] ?? entityTypes[0]);
      const lastModifiedDateTime =
        typeof resource.lastModifiedDateTime === "string"
          ? resource.lastModifiedDateTime
          : typeof resource.receivedDateTime === "string"
            ? resource.receivedDateTime
            : null;
      return {
        hitId,
        rank: Number(h.rank ?? idx + 1),
        entityType,
        title,
        summary,
        webUrl,
        lastModifiedDateTime,
        untrustedFramedContent: wrapUntrustedExternalContent(`m365-search:${hitId}`, `${title}\n${summary}`),
      };
    });
    return {
      total: Number(container.total ?? hits.length),
      moreResultsAvailable: Boolean(container.moreResultsAvailable),
      hits,
    };
  }

  // ── SharePoint Enhancements (Upload Session, Format, Versions, Lists) ─────

  async uploadLargeSharePointDocument(
    siteId: string,
    relativePath: string,
    bytes: Uint8Array,
    options: { conflictBehavior?: "rename" | "replace" | "fail"; chunkSizeBytes?: number } = {},
  ): Promise<SharePointUploadSessionResult> {
    this.assertSiteAllowed(siteId);
    if (
      relativePath.includes("..") ||
      relativePath.startsWith("/") ||
      relativePath.includes("\\") ||
      /%2f|%5c/i.test(relativePath)
    ) {
      throw new GraphApiError("Unsafe SharePoint document path rejected.", 400);
    }
    if (bytes.byteLength === 0) {
      throw new GraphApiError("Cannot upload an empty file via upload session.", 400);
    }
    const encodedPath = relativePath.split("/").map(encodeURIComponent).join("/");
    const session = await this.graphFetch<{ uploadUrl?: string }>(
      `/sites/${encodeURIComponent(siteId)}/drive/root:/${encodedPath}:/createUploadSession`,
      {
        method: "POST",
        body: JSON.stringify({
          item: {
            "@microsoft.graph.conflictBehavior": options.conflictBehavior ?? "rename",
          },
        }),
      },
    );
    if (!session.uploadUrl) {
      throw new GraphApiError("SharePoint createUploadSession did not return an uploadUrl.", 502);
    }
    // Chunk size must be a multiple of 320 KiB per Graph upload session spec.
    const chunkSize = options.chunkSizeBytes ?? 320 * 1024 * 10; // 3.2 MiB
    const total = bytes.byteLength;
    let finalItem: Record<string, unknown> = {};
    for (let offset = 0; offset < total; offset += chunkSize) {
      const end = Math.min(offset + chunkSize, total);
      const chunk = bytes.subarray(offset, end);
      const res = await this.fetchImpl(session.uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Length": String(chunk.byteLength),
          "Content-Range": `bytes ${offset}-${end - 1}/${total}`,
        },
        body: Buffer.from(chunk),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok && res.status !== 202) {
        const errBody = await res.text().catch(() => "");
        throw new GraphApiError(`SharePoint chunk upload failed (${res.status})`, res.status, errBody);
      }
      if (res.status === 200 || res.status === 201) {
        finalItem = (await res.json()) as Record<string, unknown>;
      }
    }
    return {
      id: String(finalItem.id ?? ""),
      name: String(finalItem.name ?? relativePath),
      webUrl: String(finalItem.webUrl ?? ""),
      size: Number(finalItem.size ?? total),
    };
  }

  async readDocumentAsFormat(siteId: string, itemId: string, format: "pdf" | "html" = "pdf"): Promise<Uint8Array> {
    this.assertSiteAllowed(siteId);
    const res = await this.fetchGetWithRetry(
      `${this.baseUrl}/sites/${encodeURIComponent(siteId)}/drive/items/${encodeURIComponent(itemId)}/content?format=${encodeURIComponent(format)}`,
      {
        headers: { Authorization: `Bearer ${this.accessToken}` },
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (res.status === 401) throw new GraphTokenUnavailableError();
    if (!res.ok) throw new GraphApiError(`Failed to convert SharePoint item ${itemId} to ${format}`, res.status);
    return new Uint8Array(await res.arrayBuffer());
  }

  async listDocumentVersions(siteId: string, itemId: string): Promise<SharePointVersionSummary[]> {
    this.assertSiteAllowed(siteId);
    const { items } = await this.graphFetchAll(
      `/sites/${encodeURIComponent(siteId)}/drive/items/${encodeURIComponent(itemId)}/versions?$select=id,lastModifiedDateTime,size,lastModifiedBy`,
    );
    return items.map((v) => {
      const by = (v.lastModifiedBy as Record<string, unknown> | undefined)?.user as Record<string, unknown> | undefined;
      return {
        id: String(v.id ?? ""),
        lastModifiedDateTime: String(v.lastModifiedDateTime ?? ""),
        size: Number(v.size ?? 0),
        lastModifiedBy: typeof by?.displayName === "string" ? by.displayName : null,
      };
    });
  }

  async listSiteLists(siteId: string): Promise<SharePointListSummary[]> {
    this.assertSiteAllowed(siteId);
    const { items } = await this.graphFetchAll(
      `/sites/${encodeURIComponent(siteId)}/lists?$select=id,displayName,webUrl,list`,
    );
    return items.map((l) => {
      const listInfo = l.list as Record<string, unknown> | undefined;
      return {
        id: String(l.id ?? ""),
        displayName: String(l.displayName ?? ""),
        webUrl: String(l.webUrl ?? ""),
        template: typeof listInfo?.template === "string" ? listInfo.template : null,
      };
    });
  }

  async listSiteListItems(siteId: string, listId: string, top = 50): Promise<SharePointListItemSummary[]> {
    this.assertSiteAllowed(siteId);
    const safeTop = Math.max(1, Math.min(top, 100));
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(
      `/sites/${encodeURIComponent(siteId)}/lists/${encodeURIComponent(listId)}/items?$expand=fields&$top=${safeTop}`,
    );
    return (data.value ?? []).map((item) => {
      const fields = (item.fields as Record<string, unknown> | undefined) ?? {};
      const id = String(item.id ?? "");
      return {
        id,
        webUrl: String(item.webUrl ?? ""),
        lastModifiedDateTime: String(item.lastModifiedDateTime ?? ""),
        fields,
        untrustedFramedFields: wrapUntrustedExternalContent(
          `sharepoint-list:${siteId}:${listId}:${id}`,
          JSON.stringify(fields),
        ),
      };
    });
  }

  // ── Outlook Mail Reading & Draft Replies ──────────────────────────────────

  async listInboxMessages(options: { top?: number; search?: string; unreadOnly?: boolean } = {}): Promise<{
    items: MailMessageSummary[];
    truncated: boolean;
  }> {
    const safeTop = Math.max(1, Math.min(options.top ?? 15, 50));
    const params = new URLSearchParams({
      $top: String(safeTop + 1),
      $select: "id,conversationId,subject,from,receivedDateTime,isRead,importance,hasAttachments,webLink,bodyPreview",
    });
    const headers: Record<string, string> = {};
    if (options.search?.trim()) {
      params.set("$search", `"${options.search.trim().replace(/"/g, "")}"`);
      headers.ConsistencyLevel = "eventual";
    } else {
      params.set("$orderby", "receivedDateTime desc");
      if (options.unreadOnly) params.set("$filter", "isRead eq false");
    }
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(
      `/me/mailFolders/inbox/messages?${params.toString()}`,
      { headers },
    );
    const raw = data.value ?? [];
    const truncated = raw.length > safeTop;
    const items: MailMessageSummary[] = raw.slice(0, safeTop).map((m) => {
      const fromObj = (m.from as Record<string, unknown> | undefined)?.emailAddress as
        | Record<string, unknown>
        | undefined;
      const from = String(fromObj?.address ?? fromObj?.name ?? "unknown");
      const subject = String(m.subject ?? "(No subject)");
      const preview = String(m.bodyPreview ?? "");
      const id = String(m.id ?? "");
      return {
        id,
        conversationId: String(m.conversationId ?? ""),
        subject,
        from,
        receivedDateTime: String(m.receivedDateTime ?? ""),
        isRead: Boolean(m.isRead),
        importance: String(m.importance ?? "normal"),
        hasAttachments: Boolean(m.hasAttachments),
        webLink: typeof m.webLink === "string" ? m.webLink : null,
        untrustedFramedPreview: wrapUntrustedExternalContent(
          `outlook-mail:${id}`,
          `From: ${from}\nSubject: ${subject}\n${preview}`,
        ),
      };
    });
    return { items, truncated };
  }

  async readMessageAsUntrustedData(messageId: string): Promise<MailMessageDetail> {
    const m = await this.graphFetch<Record<string, unknown>>(
      `/me/messages/${encodeURIComponent(messageId)}?$select=id,conversationId,subject,from,toRecipients,ccRecipients,receivedDateTime,isRead,importance,hasAttachments,webLink,bodyPreview,body`,
    );
    const fromObj = (m.from as Record<string, unknown> | undefined)?.emailAddress as
      | Record<string, unknown>
      | undefined;
    const from = String(fromObj?.address ?? fromObj?.name ?? "unknown");
    const subject = String(m.subject ?? "(No subject)");
    const bodyObj = (m.body as Record<string, unknown> | undefined) ?? {};
    const bodyText = String(bodyObj.content ?? m.bodyPreview ?? "");
    const extractRecipients = (raw: unknown): string[] =>
      Array.isArray(raw)
        ? (raw as Array<Record<string, unknown>>)
            .map((r) =>
              String(((r.emailAddress as Record<string, unknown> | undefined)?.address as string | undefined) ?? ""),
            )
            .filter(Boolean)
        : [];
    return {
      id: String(m.id ?? messageId),
      conversationId: String(m.conversationId ?? ""),
      subject,
      from,
      toRecipients: extractRecipients(m.toRecipients),
      ccRecipients: extractRecipients(m.ccRecipients),
      receivedDateTime: String(m.receivedDateTime ?? ""),
      isRead: Boolean(m.isRead),
      importance: String(m.importance ?? "normal"),
      hasAttachments: Boolean(m.hasAttachments),
      webLink: typeof m.webLink === "string" ? m.webLink : null,
      untrustedFramedPreview: wrapUntrustedExternalContent(
        `outlook-mail:${messageId}:preview`,
        String(m.bodyPreview ?? ""),
      ),
      untrustedFramedBody: wrapUntrustedExternalContent(
        `outlook-mail:${messageId}:body`,
        `From: ${from}\nSubject: ${subject}\n\n${bodyText}`,
      ),
    };
  }

  /**
   * Draft-only in-thread reply (POST /me/messages/{id}/createReply or createReplyAll).
   * Explicitly NEVER sends the reply.
   */
  async createReplyDraft(messageId: string, comment: string, replyAll = false): Promise<OutlookDraftCreated> {
    const action = replyAll ? "createReplyAll" : "createReply";
    const draft = await this.graphFetch<{ id: string; webLink?: string }>(
      `/me/messages/${encodeURIComponent(messageId)}/${action}`,
      {
        method: "POST",
        body: JSON.stringify({ comment }),
      },
    );
    return {
      draftId: draft.id,
      webLink: draft.webLink ?? null,
      status: "draft_only_requires_approval_to_send",
    };
  }

  // ── Calendar Scheduling & Approval-Gated Event Creation ───────────────────

  async findMeetingTimes(input: FindMeetingTimesInput): Promise<MeetingTimeSuggestion[]> {
    const durationMinutes = Math.max(15, Math.min(input.durationMinutes ?? 30, 480));
    const body: Record<string, unknown> = {
      attendees: input.attendees.map((address) => ({
        type: "required",
        emailAddress: { address },
      })),
      meetingDuration: `PT${durationMinutes}M`,
      maxCandidates: Math.max(1, Math.min(input.maxCandidates ?? 5, 20)),
    };
    if (input.startDateTime && input.endDateTime) {
      body.timeConstraint = {
        activityDomain: "work",
        timeSlots: [
          {
            start: { dateTime: input.startDateTime, timeZone: "UTC" },
            end: { dateTime: input.endDateTime, timeZone: "UTC" },
          },
        ],
      };
    }
    const data = await this.graphFetch<{ meetingTimeSuggestions?: Array<Record<string, unknown>> }>(
      `/me/findMeetingTimes`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
    return (data.meetingTimeSuggestions ?? []).map((s) => {
      const slot = (s.meetingTimeSlot as Record<string, unknown> | undefined) ?? {};
      const start = String((slot.start as Record<string, unknown> | undefined)?.dateTime ?? "");
      const end = String((slot.end as Record<string, unknown> | undefined)?.dateTime ?? "");
      const att = Array.isArray(s.attendeeAvailability)
        ? (s.attendeeAvailability as Array<Record<string, unknown>>).map((a) => ({
            attendee: String(
              ((a.attendee as Record<string, unknown> | undefined)?.emailAddress as Record<string, unknown> | undefined)
                ?.address ?? "",
            ),
            availability: String(a.availability ?? "unknown"),
          }))
        : [];
      return {
        confidence: Number(s.confidence ?? 0),
        start,
        end,
        attendeeAvailability: att,
        suggestionReason: String(s.suggestionReason ?? ""),
      };
    });
  }

  async getSchedule(
    schedules: string[],
    startDateTime: string,
    endDateTime: string,
    timeZone = "UTC",
  ): Promise<ScheduleItemSummary[]> {
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(`/me/calendar/getSchedule`, {
      method: "POST",
      body: JSON.stringify({
        schedules,
        startTime: { dateTime: startDateTime, timeZone },
        endTime: { dateTime: endDateTime, timeZone },
        availabilityViewInterval: 30,
      }),
    });
    return (data.value ?? []).map((item) => ({
      scheduleId: String(item.scheduleId ?? ""),
      availabilityView: String(item.availabilityView ?? ""),
      busySlots: Array.isArray(item.scheduleItems)
        ? (item.scheduleItems as Array<Record<string, unknown>>).map((si) => ({
            start: String((si.start as Record<string, unknown> | undefined)?.dateTime ?? ""),
            end: String((si.end as Record<string, unknown> | undefined)?.dateTime ?? ""),
            status: String(si.status ?? "busy"),
          }))
        : [],
    }));
  }

  async createCalendarEvent(input: CalendarEventCreateInput): Promise<CalendarEventCreated> {
    const tz = input.timeZone ?? "UTC";
    const body: Record<string, unknown> = {
      subject: input.subject,
      start: { dateTime: input.startDateTime, timeZone: tz },
      end: { dateTime: input.endDateTime, timeZone: tz },
      ...(input.bodyText ? { body: { contentType: "Text", content: input.bodyText } } : {}),
      ...(input.location ? { location: { displayName: input.location } } : {}),
      ...(input.isOnlineMeeting ? { isOnlineMeeting: true, onlineMeetingProvider: "teamsForBusiness" } : {}),
      ...(input.attendees && input.attendees.length > 0
        ? {
            attendees: input.attendees.map((address) => ({
              emailAddress: { address },
              type: "required",
            })),
          }
        : {}),
    };
    const ev = await this.graphFetch<Record<string, unknown>>(`/me/events`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    const onlineMeeting = ev.onlineMeeting as Record<string, unknown> | undefined;
    return {
      id: String(ev.id ?? ""),
      subject: String(ev.subject ?? input.subject),
      webLink: typeof ev.webLink === "string" ? ev.webLink : null,
      joinUrl: typeof onlineMeeting?.joinUrl === "string" ? onlineMeeting.joinUrl : null,
    };
  }

  // ── Microsoft To Do ───────────────────────────────────────────────────────

  async listTodoLists(): Promise<TodoListSummary[]> {
    const { items } = await this.graphFetchAll(`/me/todo/lists`);
    return items.map((l) => ({
      id: String(l.id ?? ""),
      displayName: String(l.displayName ?? ""),
      isOwner: Boolean(l.isOwner ?? true),
      wellknownListName: String(l.wellknownListName ?? "none"),
    }));
  }

  async listTodoTasks(listId: string, top = 50): Promise<TodoTaskSummary[]> {
    const safeTop = Math.max(1, Math.min(top, 100));
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(
      `/me/todo/lists/${encodeURIComponent(listId)}/tasks?$top=${safeTop}`,
    );
    return (data.value ?? []).map((t) => {
      const id = String(t.id ?? "");
      const bodyContent = String((t.body as Record<string, unknown> | undefined)?.content ?? "");
      const due = (t.dueDateTime as Record<string, unknown> | undefined)?.dateTime;
      return {
        id,
        title: String(t.title ?? ""),
        status: String(t.status ?? "notStarted"),
        importance: String(t.importance ?? "normal"),
        dueDateTime: typeof due === "string" ? due : null,
        untrustedFramedBody: wrapUntrustedExternalContent(`todo:${listId}:${id}`, bodyContent || String(t.title ?? "")),
      };
    });
  }

  async createTodoTask(
    listId: string,
    input: { title: string; bodyText?: string; dueDateTime?: string; importance?: "low" | "normal" | "high" },
  ): Promise<TodoTaskSummary> {
    const created = await this.graphFetch<Record<string, unknown>>(
      `/me/todo/lists/${encodeURIComponent(listId)}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: input.title,
          ...(input.importance ? { importance: input.importance } : {}),
          ...(input.bodyText ? { body: { contentType: "text", content: input.bodyText } } : {}),
          ...(input.dueDateTime ? { dueDateTime: { dateTime: input.dueDateTime, timeZone: "UTC" } } : {}),
        }),
      },
    );
    const id = String(created.id ?? "");
    return {
      id,
      title: String(created.title ?? input.title),
      status: String(created.status ?? "notStarted"),
      importance: String(created.importance ?? input.importance ?? "normal"),
      dueDateTime: input.dueDateTime ?? null,
      untrustedFramedBody: wrapUntrustedExternalContent(`todo:${listId}:${id}`, input.bodyText ?? input.title),
    };
  }

  // ── People, Org Hierarchy, Presence & Insights ────────────────────────────

  async listRelevantPeople(top = 10): Promise<RelevantPersonSummary[]> {
    const safeTop = Math.max(1, Math.min(top, 50));
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(
      `/me/people?$top=${safeTop}&$select=id,displayName,scoredEmailAddresses,jobTitle,department`,
    );
    return (data.value ?? []).map((p) => {
      const emails = Array.isArray(p.scoredEmailAddresses)
        ? (p.scoredEmailAddresses as Array<Record<string, unknown>>)
        : [];
      return {
        id: String(p.id ?? ""),
        displayName: String(p.displayName ?? ""),
        mail: typeof emails[0]?.address === "string" ? emails[0].address : null,
        jobTitle: typeof p.jobTitle === "string" ? p.jobTitle : null,
        department: typeof p.department === "string" ? p.department : null,
      };
    });
  }

  async getUserManager(userId = "me"): Promise<RelevantPersonSummary | null> {
    const path = userId === "me" ? `/me/manager` : `/users/${encodeURIComponent(userId)}/manager`;
    try {
      const u = await this.graphFetch<Record<string, unknown>>(
        `${path}?$select=id,displayName,mail,jobTitle,department`,
      );
      return {
        id: String(u.id ?? ""),
        displayName: String(u.displayName ?? ""),
        mail: typeof u.mail === "string" ? u.mail : null,
        jobTitle: typeof u.jobTitle === "string" ? u.jobTitle : null,
        department: typeof u.department === "string" ? u.department : null,
      };
    } catch (err) {
      if (err instanceof GraphApiError && err.statusCode === 404) return null;
      throw err;
    }
  }

  async listDirectReports(userId = "me"): Promise<RelevantPersonSummary[]> {
    const path = userId === "me" ? `/me/directReports` : `/users/${encodeURIComponent(userId)}/directReports`;
    const { items } = await this.graphFetchAll(`${path}?$select=id,displayName,mail,jobTitle,department`);
    return items.map((u) => ({
      id: String(u.id ?? ""),
      displayName: String(u.displayName ?? ""),
      mail: typeof u.mail === "string" ? u.mail : null,
      jobTitle: typeof u.jobTitle === "string" ? u.jobTitle : null,
      department: typeof u.department === "string" ? u.department : null,
    }));
  }

  async getUserPresence(userId = "me"): Promise<UserPresenceSummary> {
    const path = userId === "me" ? `/me/presence` : `/users/${encodeURIComponent(userId)}/presence`;
    const p = await this.graphFetch<Record<string, unknown>>(path);
    const statusMsg = (
      (p.statusMessage as Record<string, unknown> | undefined)?.message as Record<string, unknown> | undefined
    )?.content;
    return {
      id: String(p.id ?? userId),
      availability: String(p.availability ?? "PresenceUnknown"),
      activity: String(p.activity ?? "PresenceUnknown"),
      statusMessage: typeof statusMsg === "string" ? statusMsg : null,
    };
  }

  async getPresencesByUserId(userIds: string[]): Promise<UserPresenceSummary[]> {
    if (userIds.length === 0) return [];
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(
      `/communications/getPresencesByUserId`,
      {
        method: "POST",
        body: JSON.stringify({ ids: userIds.slice(0, 650) }),
      },
    );
    return (data.value ?? []).map((p) => ({
      id: String(p.id ?? ""),
      availability: String(p.availability ?? "PresenceUnknown"),
      activity: String(p.activity ?? "PresenceUnknown"),
      statusMessage: null,
    }));
  }

  async listInsights(kind: "trending" | "used" | "shared", top = 15): Promise<GraphInsightSummary[]> {
    const safeTop = Math.max(1, Math.min(top, 50));
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(
      `/me/insights/${kind}?$top=${safeTop}`,
    );
    return (data.value ?? []).map((item) => {
      const viz = (item.resourceVisualization as Record<string, unknown> | undefined) ?? {};
      const ref = (item.resourceReference as Record<string, unknown> | undefined) ?? {};
      return {
        id: String(item.id ?? ""),
        kind,
        title: String(viz.title ?? "(Untitled)"),
        webUrl: typeof ref.webUrl === "string" ? ref.webUrl : null,
        resourceType: typeof viz.type === "string" ? viz.type : null,
        lastModifiedDateTime: typeof item.lastModifiedDateTime === "string" ? item.lastModifiedDateTime : null,
      };
    });
  }

  // ── OneNote ───────────────────────────────────────────────────────────────

  async listOneNoteNotebooks(): Promise<OneNoteNotebookSummary[]> {
    const { items } = await this.graphFetchAll(`/me/onenote/notebooks?$select=id,displayName,links`);
    return items.map((n) => {
      const links = n.links as Record<string, unknown> | undefined;
      const web = links?.oneNoteWebUrl as Record<string, unknown> | undefined;
      return {
        id: String(n.id ?? ""),
        displayName: String(n.displayName ?? ""),
        webUrl: typeof web?.href === "string" ? web.href : null,
      };
    });
  }

  async listOneNotePages(sectionId?: string, top = 25): Promise<OneNotePageSummary[]> {
    const safeTop = Math.max(1, Math.min(top, 50));
    const path = sectionId
      ? `/me/onenote/sections/${encodeURIComponent(sectionId)}/pages?$top=${safeTop}&$select=id,title,links,lastModifiedDateTime`
      : `/me/onenote/pages?$top=${safeTop}&$select=id,title,links,lastModifiedDateTime`;
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(path);
    return (data.value ?? []).map((p) => {
      const links = p.links as Record<string, unknown> | undefined;
      const web = links?.oneNoteWebUrl as Record<string, unknown> | undefined;
      return {
        id: String(p.id ?? ""),
        title: String(p.title ?? "(Untitled page)"),
        webUrl: typeof web?.href === "string" ? web.href : null,
        lastModifiedDateTime: String(p.lastModifiedDateTime ?? ""),
      };
    });
  }

  async readOneNotePageAsUntrustedData(pageId: string): Promise<string> {
    const res = await this.fetchGetWithRetry(`${this.baseUrl}/me/onenote/pages/${encodeURIComponent(pageId)}/content`, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401) throw new GraphTokenUnavailableError();
    if (!res.ok) throw new GraphApiError(`Failed to read OneNote page ${pageId}`, res.status);
    const html = await res.text();
    const textOnly = html
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 100_000);
    return wrapUntrustedExternalContent(`onenote:${pageId}`, textOnly);
  }

  // ── Teams Channel & Chat Message Context ──────────────────────────────────

  async listChannelMessages(teamId: string, channelId: string, top = 20): Promise<TeamsMessageContextSummary[]> {
    const safeTop = Math.max(1, Math.min(top, 50));
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(
      `/teams/${encodeURIComponent(teamId)}/channels/${encodeURIComponent(channelId)}/messages?$top=${safeTop}`,
    );
    return (data.value ?? []).map((m) => {
      const id = String(m.id ?? "");
      const fromUser = (m.from as Record<string, unknown> | undefined)?.user as Record<string, unknown> | undefined;
      const fromDisplayName = String(fromUser?.displayName ?? "Unknown");
      const rawBody = String((m.body as Record<string, unknown> | undefined)?.content ?? "");
      const cleanBody = rawBody
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      return {
        id,
        createdDateTime: String(m.createdDateTime ?? ""),
        fromDisplayName,
        webUrl: typeof m.webUrl === "string" ? m.webUrl : null,
        untrustedFramedContent: wrapUntrustedExternalContent(
          `teams-channel:${teamId}:${channelId}:${id}`,
          `${fromDisplayName}: ${cleanBody}`,
        ),
      };
    });
  }

  async listChatMessages(chatId: string, top = 20): Promise<TeamsMessageContextSummary[]> {
    const safeTop = Math.max(1, Math.min(top, 50));
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(
      `/me/chats/${encodeURIComponent(chatId)}/messages?$top=${safeTop}`,
    );
    return (data.value ?? []).map((m) => {
      const id = String(m.id ?? "");
      const fromUser = (m.from as Record<string, unknown> | undefined)?.user as Record<string, unknown> | undefined;
      const fromDisplayName = String(fromUser?.displayName ?? "Unknown");
      const rawBody = String((m.body as Record<string, unknown> | undefined)?.content ?? "");
      const cleanBody = rawBody
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      return {
        id,
        createdDateTime: String(m.createdDateTime ?? ""),
        fromDisplayName,
        webUrl: typeof m.webUrl === "string" ? m.webUrl : null,
        untrustedFramedContent: wrapUntrustedExternalContent(
          `teams-chat:${chatId}:${id}`,
          `${fromDisplayName}: ${cleanBody}`,
        ),
      };
    });
  }

  // ── Teams Online Meetings, Transcripts & Copilot AI Insights ──────────────

  async listOnlineMeetings(filterJoinWebUrl?: string): Promise<OnlineMeetingSummary[]> {
    const query = filterJoinWebUrl
      ? `?$filter=${encodeURIComponent(`JoinWebUrl eq '${filterJoinWebUrl.replace(/'/g, "''")}'`)}`
      : "";
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(`/me/onlineMeetings${query}`);
    return (data.value ?? []).map((m) => ({
      id: String(m.id ?? ""),
      subject: String(m.subject ?? "(Meeting)"),
      startDateTime: String(m.startDateTime ?? ""),
      endDateTime: String(m.endDateTime ?? ""),
      joinWebUrl: typeof m.joinWebUrl === "string" ? m.joinWebUrl : null,
    }));
  }

  async listMeetingTranscripts(meetingId: string, userId = "me"): Promise<MeetingTranscriptSummary[]> {
    const prefix = userId === "me" ? "/me" : `/users/${encodeURIComponent(userId)}`;
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(
      `${prefix}/onlineMeetings/${encodeURIComponent(meetingId)}/transcripts`,
    );
    return (data.value ?? []).map((t) => ({
      id: String(t.id ?? ""),
      meetingId,
      createdDateTime: String(t.createdDateTime ?? ""),
      contentUrl: typeof t.transcriptContentUrl === "string" ? t.transcriptContentUrl : null,
    }));
  }

  async readMeetingTranscriptAsUntrustedData(meetingId: string, transcriptId: string, userId = "me"): Promise<string> {
    const prefix = userId === "me" ? "/me" : `/users/${encodeURIComponent(userId)}`;
    const res = await this.fetchGetWithRetry(
      `${this.baseUrl}${prefix}/onlineMeetings/${encodeURIComponent(meetingId)}/transcripts/${encodeURIComponent(transcriptId)}/content?$format=text/vtt`,
      {
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          Accept: "text/vtt",
        },
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (res.status === 401) throw new GraphTokenUnavailableError();
    if (!res.ok) throw new GraphApiError(`Failed to read meeting transcript ${transcriptId}`, res.status);
    const vtt = (await res.text()).slice(0, 250_000);
    return wrapUntrustedExternalContent(`teams-meeting-transcript:${meetingId}:${transcriptId}`, vtt);
  }

  async listMeetingAiInsights(meetingId: string, userId = "me"): Promise<MeetingAiInsightSummary[]> {
    const userSegment = userId === "me" ? "me" : encodeURIComponent(userId);
    const data = await this.graphFetch<{ value?: Array<Record<string, unknown>> }>(
      `/copilot/users/${userSegment}/onlineMeetings/${encodeURIComponent(meetingId)}/aiInsights`,
    );
    return (data.value ?? []).map((ins) => this.parseMeetingAiInsight(meetingId, ins));
  }

  async getMeetingAiInsight(meetingId: string, insightId: string, userId = "me"): Promise<MeetingAiInsightSummary> {
    const userSegment = userId === "me" ? "me" : encodeURIComponent(userId);
    const ins = await this.graphFetch<Record<string, unknown>>(
      `/copilot/users/${userSegment}/onlineMeetings/${encodeURIComponent(meetingId)}/aiInsights/${encodeURIComponent(insightId)}`,
    );
    return this.parseMeetingAiInsight(meetingId, ins);
  }

  private parseMeetingAiInsight(meetingId: string, ins: Record<string, unknown>): MeetingAiInsightSummary {
    const id = String(ins.id ?? "");
    const notes = Array.isArray(ins.meetingNotes)
      ? (ins.meetingNotes as Array<Record<string, unknown>>).map((n) => ({
          title: String(n.title ?? ""),
          text: String(n.text ?? ""),
        }))
      : [];
    const actionItems = Array.isArray(ins.actionItems)
      ? (ins.actionItems as Array<Record<string, unknown>>).map((a) => ({
          title: String(a.title ?? ""),
          text: String(a.text ?? ""),
          ownerDisplayName: typeof a.ownerDisplayName === "string" ? a.ownerDisplayName : null,
        }))
      : [];
    const plain = [
      ...notes.map((n) => `Note: ${n.title} — ${n.text}`),
      ...actionItems.map((a) => `Action (${a.ownerDisplayName ?? "unassigned"}): ${a.title} — ${a.text}`),
    ].join("\n");
    return {
      id,
      meetingId,
      createdDateTime: typeof ins.createdDateTime === "string" ? ins.createdDateTime : null,
      meetingNotes: notes,
      actionItems,
      untrustedFramedSummary: wrapUntrustedExternalContent(
        `copilot-meeting-insight:${meetingId}:${id}`,
        plain || "(no meeting insights)",
      ),
    };
  }

  // ── Batching, Delta Queries & Change Notifications (Webhooks) ─────────────

  async batch(requests: GraphBatchRequestItem[]): Promise<GraphBatchResponseItem[]> {
    if (requests.length === 0) return [];
    if (requests.length > 20) {
      throw new GraphApiError("Microsoft Graph $batch supports at most 20 sub-requests per call.", 400);
    }
    const data = await this.graphFetch<{ responses?: GraphBatchResponseItem[] }>(`/$batch`, {
      method: "POST",
      body: JSON.stringify({ requests }),
    });
    return data.responses ?? [];
  }

  async fetchDelta(resourcePathOrDeltaLink: string): Promise<GraphDeltaResult> {
    const items: Array<Record<string, unknown>> = [];
    let next: string | null = resourcePathOrDeltaLink;
    let deltaLink: string | null = null;
    let pages = 0;
    while (next && pages < 10 && items.length < 1000) {
      const data: {
        value?: Array<Record<string, unknown>>;
        "@odata.nextLink"?: unknown;
        "@odata.deltaLink"?: unknown;
      } = await this.graphFetch(next);
      items.push(...(data.value ?? []));
      if (typeof data["@odata.deltaLink"] === "string") {
        deltaLink = data["@odata.deltaLink"];
        next = null;
      } else if (typeof data["@odata.nextLink"] === "string") {
        const candidate = data["@odata.nextLink"];
        try {
          next = new URL(candidate).origin === new URL(this.baseUrl).origin ? candidate : null;
        } catch {
          next = null;
        }
      } else {
        next = null;
      }
      pages++;
    }
    return { items, deltaLink, truncated: next !== null };
  }

  async createSubscription(input: GraphSubscriptionInput): Promise<GraphSubscriptionSummary> {
    const created = await this.graphFetch<Record<string, unknown>>(`/subscriptions`, {
      method: "POST",
      body: JSON.stringify(input),
    });
    return {
      id: String(created.id ?? ""),
      resource: String(created.resource ?? input.resource),
      changeType: String(created.changeType ?? input.changeType),
      notificationUrl: String(created.notificationUrl ?? input.notificationUrl),
      expirationDateTime: String(created.expirationDateTime ?? input.expirationDateTime),
    };
  }

  async renewSubscription(subscriptionId: string, expirationDateTime: string): Promise<GraphSubscriptionSummary> {
    const updated = await this.graphFetch<Record<string, unknown>>(
      `/subscriptions/${encodeURIComponent(subscriptionId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ expirationDateTime }),
      },
    );
    return {
      id: String(updated.id ?? subscriptionId),
      resource: String(updated.resource ?? ""),
      changeType: String(updated.changeType ?? ""),
      notificationUrl: String(updated.notificationUrl ?? ""),
      expirationDateTime: String(updated.expirationDateTime ?? expirationDateTime),
    };
  }

  async deleteSubscription(subscriptionId: string): Promise<void> {
    await this.graphFetch(`/subscriptions/${encodeURIComponent(subscriptionId)}`, {
      method: "DELETE",
    });
  }

  // ── Microsoft 365 Copilot Graph APIs (/copilot/* & Connectors) ────────────

  private betaUrl(path: string): string {
    const betaBase = this.baseUrl.replace(/\/v1\.0$/i, "/beta");
    return `${betaBase}${path}`;
  }

  async copilotRetrieval(input: CopilotRetrievalInput): Promise<CopilotRetrievalHit[]> {
    const data = await this.graphFetch<{ retrievalHits?: Array<Record<string, unknown>> }>(`/copilot/retrieval`, {
      method: "POST",
      body: JSON.stringify({
        queryString: input.queryString,
        dataSource: input.dataSource,
        ...(input.filterExpression ? { filterExpression: input.filterExpression } : {}),
        ...(input.maximumNumberOfResults ? { maximumNumberOfResults: input.maximumNumberOfResults } : {}),
        ...(input.resourceMetadata ? { resourceMetadata: input.resourceMetadata } : {}),
      }),
    });
    return (data.retrievalHits ?? []).map((hit, idx) => {
      const webUrl = String(hit.webUrl ?? "");
      const extracts = Array.isArray(hit.extracts)
        ? (hit.extracts as Array<Record<string, unknown>>).map((e) => ({
            text: String(e.text ?? ""),
            ...(typeof e.relevanceScore === "number" ? { relevanceScore: e.relevanceScore } : {}),
          }))
        : [];
      const sensitivity = (hit.sensitivityLabel as Record<string, unknown> | undefined)?.displayName;
      const joined = extracts.map((e) => e.text).join("\n---\n");
      return {
        webUrl,
        resourceType: String(hit.resourceType ?? input.dataSource),
        sensitivityLabel: typeof sensitivity === "string" ? sensitivity : null,
        extracts,
        untrustedFramedContent: wrapUntrustedExternalContent(`copilot-retrieval:${idx}:${webUrl}`, joined || webUrl),
      };
    });
  }

  async copilotSearch(input: CopilotSearchInput): Promise<SearchHitSummary[]> {
    const data = await this.graphFetch<{ searchHits?: Array<Record<string, unknown>> }>(
      this.betaUrl("/copilot/search"),
      {
        method: "POST",
        body: JSON.stringify({
          query: input.query,
          ...(input.pageSize ? { pageSize: Math.max(1, Math.min(input.pageSize, 50)) } : {}),
          ...(input.dataSources ? { dataSources: input.dataSources } : {}),
        }),
      },
    );
    return (data.searchHits ?? []).map((hit, idx) => {
      const hitId = String(hit.id ?? `copilot-hit-${idx}`);
      const title = String(hit.title ?? hit.name ?? "(Untitled)");
      const summary = String(hit.preview ?? hit.summary ?? "");
      const webUrl = typeof hit.webUrl === "string" ? hit.webUrl : null;
      return {
        hitId,
        rank: idx + 1,
        entityType: String(hit.resourceType ?? "copilotSearch"),
        title,
        summary,
        webUrl,
        lastModifiedDateTime: typeof hit.lastModifiedDateTime === "string" ? hit.lastModifiedDateTime : null,
        untrustedFramedContent: wrapUntrustedExternalContent(`copilot-search:${hitId}`, `${title}\n${summary}`),
      };
    });
  }

  async copilotCreateConversation(): Promise<CopilotConversationSummary> {
    const data = await this.graphFetch<Record<string, unknown>>(this.betaUrl("/copilot/conversations"), {
      method: "POST",
      body: JSON.stringify({}),
    });
    return {
      id: String(data.id ?? ""),
      createdDateTime: String(data.createdDateTime ?? new Date().toISOString()),
      status: String(data.status ?? "active"),
    };
  }

  async copilotChat(
    conversationId: string,
    message: string,
    additionalContext?: Array<{ text: string }>,
  ): Promise<CopilotChatResponse> {
    const data = await this.graphFetch<Record<string, unknown>>(
      this.betaUrl(`/copilot/conversations/${encodeURIComponent(conversationId)}/chat`),
      {
        method: "POST",
        body: JSON.stringify({
          message: { text: message },
          ...(additionalContext ? { additionalContext } : {}),
        }),
      },
    );
    const messages = Array.isArray(data.messages) ? (data.messages as Array<Record<string, unknown>>) : [];
    const last = messages[messages.length - 1];
    const replyText = String(last?.text ?? data.text ?? "");
    const attributions = Array.isArray(last?.attributions) ? (last.attributions as Array<Record<string, unknown>>) : [];
    return {
      conversationId,
      replyText,
      untrustedFramedReply: wrapUntrustedExternalContent(
        `copilot-chat:${conversationId}`,
        replyText || "(empty reply)",
      ),
      citations: attributions.map((a) => ({
        title: String(a.providerDisplayName ?? a.title ?? "Source"),
        url: String(a.seeMoreWebUrl ?? a.url ?? ""),
      })),
    };
  }

  async listExternalConnections(): Promise<ExternalConnectionSummary[]> {
    const { items } = await this.graphFetchAll(`/external/connections`);
    return items.map((c) => ({
      id: String(c.id ?? ""),
      name: String(c.name ?? ""),
      description: String(c.description ?? ""),
      state: String(c.state ?? "unknown"),
    }));
  }

  async upsertExternalItem(input: ExternalItemUpsertInput): Promise<void> {
    await this.graphFetch(
      `/external/connections/${encodeURIComponent(input.connectionId)}/items/${encodeURIComponent(input.itemId)}`,
      {
        method: "PUT",
        body: JSON.stringify({
          acl: input.acl ?? [{ type: "everyone", value: "everyone", accessType: "grant" }],
          properties: {
            title: input.title,
            url: input.url,
            ...(input.properties ?? {}),
          },
          content: {
            value: input.contentText,
            type: "text",
          },
        }),
      },
    );
  }
}
