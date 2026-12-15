import { wrapUntrustedExternalContent } from "@hermes365/auth";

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
}

export interface CalendarEventSummary {
  id: string;
  subject: string;
  start: string;
  end: string;
  webLink?: string;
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

  async listUpcomingCalendarEvents(
    top = 10,
  ): Promise<{ items: CalendarEventSummary[]; truncated: boolean }> {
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
      )}&$top=${safeTop + 1}&$orderby=start/dateTime&$select=id,subject,start,end,webLink`,
    );

    const raw = data.value ?? [];
    const truncated = raw.length > safeTop;
    const items = raw.slice(0, safeTop).map((ev) => {
      const subject = String(ev.subject ?? "(No subject)");
      const start = String((ev.start as Record<string, unknown> | undefined)?.dateTime ?? "");
      const end = String((ev.end as Record<string, unknown> | undefined)?.dateTime ?? "");
      const webLink = typeof ev.webLink === "string" && ev.webLink ? ev.webLink : undefined;
      return {
        id: String(ev.id ?? ""),
        subject,
        start,
        end,
        ...(webLink ? { webLink } : {}),
        untrustedFramedSummary: wrapUntrustedExternalContent(
          `outlook-calendar:${ev.id ?? "event"}`,
          `${subject} (${start} - ${end})`,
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
          templateParameters: [],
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
    input: { kanbanTaskId: string; title: string; dueDateTime?: string },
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
    return {
      plannerTaskId: taskId,
      kanbanTaskId: input.kanbanTaskId,
      title: body.title as string,
      direction: "one_way_kanban_to_planner",
    };
  }
}
