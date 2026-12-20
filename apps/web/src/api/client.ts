import type {
  AgentProfile,
  ApprovalDecisionInput,
  ApprovalRequest,
  CreateRunInput,
  HealthDetailed,
  ProjectContext,
  RunEvent,
  RunStatus,
} from "@hermes365/contracts";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const GRAPH_SCOPES = {
  sharePoint: ["Sites.Selected"],
  // Site *search* (GET /sites?search=) is not supported under Sites.Selected
  // (that scope only covers sites already granted to the app), so the picker
  // acquires its own incremental-consent token. Verified live: with only
  // Sites.Selected consented, the picker request failed at Graph.
  sharePointSites: ["Sites.Read.All"],
  planner: ["Tasks.ReadWrite"],
  calendar: ["Calendars.Read"],
  outlook: ["Mail.ReadWrite"],
  teamsActivity: ["TeamsActivity.Send"],
  users: ["User.Read.All"],
  mailRead: ["Mail.Read"],
  calendarWrite: ["Calendars.ReadWrite"],
  calendarShared: ["Calendars.Read.Shared"],
  people: ["People.Read"],
  presence: ["Presence.Read"],
  presenceAll: ["Presence.Read.All"],
  onenote: ["Notes.Read"],
  channelMessages: ["ChannelMessage.Read.All"],
  chatMessages: ["Chat.Read"],
  meetings: ["OnlineMeetings.Read"],
  meetingTranscripts: ["OnlineMeetingTranscript.Read.All"],
  meetingAiInsights: ["OnlineMeetingAiInsight.Read.All"],
  copilotRetrieval: ["Files.Read.All"],
  connectorsRead: ["ExternalConnection.Read.All"],
  connectorsWrite: ["ExternalItem.ReadWrite.OwnedBy"],
  workiq: ["api://workiq.svc.cloud.microsoft/WorkIQAgent.Ask"],
} as const;

/**
 * Runtime response parsing for the three highest-value surfaces.
 * On schema drift each helper warns once per call and falls back to the
 * raw cast payload, identical to the pre-validation behavior, so drift
 * becomes visible in dev/tests without breaking the UI.
 *
 * Schemas load via dynamic import (cached) so contracts/Zod stay out of the
 * eager entry bundle. Boot data fetches must NOT block first paint on that
 * chunk: until the module has resolved, the parse helpers return the raw
 * cast payload immediately (no warning) and warm the chunk up on an idle
 * callback, so validation activates within a frame or two after first
 * paint. Once loaded, helpers validate exactly as before.
 */
let schemasPromise: Promise<typeof import("@hermes365/contracts")> | null = null;
let schemasModule: typeof import("@hermes365/contracts") | null = null;
let schemasLoaded = false;
let schemaWarmupScheduled = false;

/**
 * Defer-until-idle only applies where a first paint exists (browser tab).
 * Under tests/SSR there is no paint to protect, so helpers await the chunk
 * and validate exactly as before, so drift warnings and schema defaults keep
 * their original semantics there.
 */
const deferSchemaLoadUntilIdle =
  typeof window !== "undefined" &&
  !(globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.VITEST;

function loadSchemas(): Promise<typeof import("@hermes365/contracts")> {
  if (!schemasPromise) {
    // Reset on rejection so a stale-tab chunk 404 can recover on Retry
    // instead of caching the rejected promise forever.
    schemasPromise = import("@hermes365/contracts")
      .then((mod) => {
        schemasModule = mod;
        schemasLoaded = true;
        return mod;
      })
      .catch((err: unknown) => {
        schemasPromise = null;
        throw err;
      });
  }
  return schemasPromise;
}

/** Kick off the contracts/Zod chunk on idle so first-paint fetches don't await it. */
function scheduleSchemaWarmup(): void {
  if (schemasLoaded || schemaWarmupScheduled) return;
  schemaWarmupScheduled = true;
  const kick = () => {
    void loadSchemas().catch(() => {
      // Allow a later parse to retry the warm-up after a failed load.
      schemaWarmupScheduled = false;
    });
  };
  const ric = (
    globalThis as {
      requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number;
    }
  ).requestIdleCallback;
  if (typeof ric === "function") {
    ric.call(globalThis, kick, { timeout: 1000 });
  } else {
    setTimeout(kick, 0);
  }
}

export async function parseHealthDetailed(input: unknown): Promise<HealthDetailed> {
  if (!schemasLoaded || !schemasModule) {
    if (deferSchemaLoadUntilIdle) {
      scheduleSchemaWarmup();
      return input as HealthDetailed;
    }
    await loadSchemas();
  }
  if (!schemasModule) return input as HealthDetailed;
  const { HealthDetailedSchema } = schemasModule;
  const result = HealthDetailedSchema.safeParse(input);
  if (result.success) return result.data;
  console.warn("[hermes365] HealthDetailed validation failed; falling back to raw payload", result.error.issues);
  return input as HealthDetailed;
}

export async function parseAgentProfiles(input: unknown): Promise<AgentProfile[]> {
  if (!schemasLoaded || !schemasModule) {
    if (deferSchemaLoadUntilIdle) {
      scheduleSchemaWarmup();
      return input as AgentProfile[];
    }
    await loadSchemas();
  }
  if (!schemasModule) return input as AgentProfile[];
  const { AgentProfileSchema } = schemasModule;
  const result = AgentProfileSchema.array().safeParse(input);
  if (result.success) return result.data;
  console.warn("[hermes365] AgentProfile[] validation failed; falling back to raw payload", result.error.issues);
  return input as AgentProfile[];
}

export async function parseProjectContexts(input: unknown): Promise<ProjectContext[]> {
  if (!schemasLoaded || !schemasModule) {
    if (deferSchemaLoadUntilIdle) {
      scheduleSchemaWarmup();
      return input as ProjectContext[];
    }
    await loadSchemas();
  }
  if (!schemasModule) return input as ProjectContext[];
  const { ProjectContextSchema } = schemasModule;
  const result = ProjectContextSchema.array().safeParse(input);
  if (result.success) return result.data;
  console.warn("[hermes365] ProjectContext[] validation failed; falling back to raw payload", result.error.issues);
  return input as ProjectContext[];
}

/** Minimal shape guard for discussion stream turns (server is source of truth). */
export function isDiscussionTurn(v: unknown): v is DiscussionResultDto["turns"][number] {
  return (
    typeof v === "object" &&
    v !== null &&
    typeof (v as { profileSlug?: unknown }).profileSlug === "string" &&
    typeof (v as { text?: unknown }).text === "string"
  );
}

/**
 * Prompt for an AI-synthesized executive briefing: facts-only grounding
 * (the model must not invent beyond the supplied lines), sectioned output.
 */
export function buildBriefingSynthesisPrompt(params: {
  projectName: string;
  calendarLines: string[];
  statsLines: string[];
  decisionLines: string[];
}): string {
  return [
    `You are preparing an executive briefing draft for "${params.projectName}".`,
    "Use ONLY the facts below; do not invent meetings, numbers, or decisions. If a section has no facts, say so in one line.",
    "",
    "Upcoming calendar:",
    ...(params.calendarLines.length ? params.calendarLines : ["- (none scheduled)"]),
    "",
    "Kanban board status:",
    ...(params.statsLines.length ? params.statsLines : ["- (board statistics unavailable)"]),
    "",
    "Recent decisions:",
    ...(params.decisionLines.length ? params.decisionLines : ["- (none recorded yet)"]),
    "",
    "Write a concise executive briefing (at most ~200 words) with sections: Summary, Schedule highlights, Board status, Recent decisions, Risks and next steps (inferred only from the facts above).",
  ].join("\n");
}

/** Minimal shape guard for a completed discussion result. */
export function isDiscussionResult(v: unknown): v is DiscussionResultDto {
  return (
    typeof v === "object" &&
    v !== null &&
    Array.isArray((v as { turns?: unknown }).turns) &&
    typeof (v as { synthesis?: unknown }).synthesis === "string"
  );
}

export interface KanbanTaskDto {
  id: string;
  title: string;
  status: string;
  assignee: string | null;
  boardSlug: string;
  body?: string;
  priority?: number;
  createdAt?: number;
  startedAt?: number | null;
  completedAt?: number | null;
  result?: string | null;
  lastFailureError?: string | null;
  workspaceKind?: string | null;
  workspacePath?: string | null;
  branchName?: string | null;
  modelOverride?: string | null;
  providerOverride?: string | null;
  skills?: string[];
  createdBy?: string | null;
  sessionId?: string | null;
  tenant?: string | null;
  maxRuntimeSeconds?: number | null;
  maxRetries?: number | null;
  projectId?: string | null;
  completionContract?: string | null;
}

export interface KanbanAssigneeDto {
  name: string;
  onDisk: boolean;
  counts: Record<string, number>;
}

export interface DiscussionResultDto {
  discussionId: string;
  topic: string;
  participants: string[];
  turns: Array<{
    round: number;
    profileSlug: string;
    text: string;
    runId: string;
    timestamp: string;
  }>;
  synthesis: string;
}

export interface SkillDto {
  slug: string;
  name: string;
  description: string;
  scope: "global" | "profile";
  category: string | null;
  tags: string[];
}

export interface ToolsetDto {
  name: string;
  label: string;
  description: string;
  enabled: boolean;
  configured: boolean;
  tools: string[];
}

export interface AuditEventDto {
  id: string;
  correlationId: string;
  actorOid: string;
  projectId?: string | null;
  action: string;
  target: string;
  approvalId?: string | null;
  outcome: "allowed" | "denied" | "error";
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface SystemMetricsDto {
  checkedAt: string;
  uptimeMs: number;
  activeRuns: number;
  pendingApprovals: number;
  pendingDeliveryIntents: number;
  dbIntegrity: {
    ok: boolean;
    issueCount: number;
    checkedAt: string;
    error?: string;
  };
  tokenUsage: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    reasoningTokens?: number;
    runsObserved: number;
    provenance: "measured" | "estimated" | "unavailable";
    estimatedCostUsd?: number | null;
    costProvenance?: "estimated" | "unavailable";
    unpricedRuns?: number;
    unpricedCacheRuns?: number;
    observedAt?: string;
    byProfile?: Record<
      string,
      {
        inputTokens: number;
        outputTokens: number;
        totalTokens: number;
        cacheReadTokens?: number;
        cacheWriteTokens?: number;
        reasoningTokens?: number;
        runs: number;
      }
    >;
  };
  tokenUsageRecent?: Array<{
    runId: string;
    profileSlug: string;
    projectId: string | null;
    model: string | null;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    reasoningTokens: number;
    recordedAt: string;
  }>;
  backupCount: number;
  scheduledBackupCount: number;
  preRestoreSnapshotCount: number;
  deadLetteredApprovals: number;
  alerts: string[];
  unhandledRejections?: number;
  telemetry?: {
    provenance: "measured" | "estimated" | "unavailable";
    observedAt: string;
    unavailableSections?: string[];
  };
  kanbanWatchesAlive: number | null;
  kanbanWatcherFailingBoards: string[];
  pendingRestore?: boolean;
}

export interface RedactedLogEntryDto {
  ts: string;
  level: "debug" | "info" | "warn" | "error";
  event: string;
  correlationId?: string;
  fields: Record<string, unknown>;
}

export interface ModelOptionsResponse {
  providers: Array<{
    slug: string;
    name: string;
    is_current?: boolean;
    authenticated?: boolean;
    models: string[];
  }>;
}

export class Hermes365ApiClient {
  /** Per-slug in-flight/resolved model-options promises (picker/drawer opens reuse one fetch). */
  private readonly modelOptionsCache = new Map<string, Promise<ModelOptionsResponse>>();

  constructor(
    private readonly getToken: () => Promise<string | null>,
    private readonly baseUrl = "",
    private readonly getGraphToken?: (scopes: string[]) => Promise<string | null>,
  ) {}

  private async request<T>(
    path: string,
    init: RequestInit = {},
    graphScopes?: readonly string[],
    options: { requireWorkIQToken?: boolean } = {},
  ): Promise<T> {
    const token = await this.getToken();
    const headers = new Headers(init.headers);
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
    if (options.requireWorkIQToken) {
      let workiqToken: string | null = null;
      let workiqFailure = "";
      try {
        workiqToken = this.getGraphToken ? await this.getGraphToken([...GRAPH_SCOPES.workiq]) : null;
      } catch (e) {
        workiqFailure = e instanceof Error ? e.message : String(e);
      }
      if (!workiqToken) {
        throw new ApiError(
          401,
          `Microsoft Work IQ access is not connected${workiqFailure ? ` (${workiqFailure})` : ""}. Connect Work IQ and approve WorkIQAgent.Ask.`,
          "WORKIQ_TOKEN_UNAVAILABLE",
        );
      }
      headers.set("x-workiq-token", workiqToken);
    }
    if (graphScopes) {
      let graphToken: string | null = null;
      let graphFailure = "";
      try {
        graphToken = this.getGraphToken ? await this.getGraphToken([...graphScopes]) : null;
      } catch (e) {
        graphFailure = e instanceof Error ? e.message : String(e);
      }
      if (!graphToken) {
        throw new ApiError(
          401,
          `Microsoft Graph access is not connected${graphFailure ? ` (${graphFailure})` : ""}. Use “Connect Microsoft 365” and approve the requested permission.`,
          "GRAPH_TOKEN_UNAVAILABLE",
        );
      }
      headers.set("X-Graph-Access-Token", graphToken);
    }
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    // Bounded wait (audit ARCH-5/REL-4): a wedged route must not hang the UI
    // action forever. Streaming endpoints — discussions/runs — use their own
    // fetches with caller-owned signals and are exempt. Caller signal merged.
    const timeoutSignal = AbortSignal.timeout(120_000);
    const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;
    // Wrap the raw TimeoutError DOMException into the client's ApiError
    // contract so callers' error handling (status-based) keeps working.
    const fetchWithTimeout = async (): Promise<Response> => {
      try {
        return await fetch(`${this.baseUrl}${path}`, { ...init, headers, signal });
      } catch (err) {
        if (err instanceof Error && err.name === "TimeoutError") {
          throw new ApiError(0, `Request timed out after 120s: ${path}`, "REQUEST_TIMEOUT");
        }
        throw err;
      }
    };
    let res = await fetchWithTimeout();
    if (!res.ok && res.status === 401 && !token) {
      // Tokenless first attempt: cold-start silent acquisition can lose its
      // first race (cache warming) and return null, producing a 401 banner
      // that mysteriously heals on the next refresh. Re-acquire once: the
      // 401 fired before any handler ran, so replaying is side-effect free.
      const retryToken = await this.getToken();
      if (retryToken) {
        void res.body?.cancel().catch(() => undefined);
        headers.set("Authorization", `Bearer ${retryToken}`);
        res = await fetchWithTimeout();
      }
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let message = text || res.statusText;
      let code: string | undefined;
      try {
        const parsed = JSON.parse(text) as { error?: unknown; code?: unknown };
        if (typeof parsed.error === "string" && parsed.error) message = parsed.error;
        if (typeof parsed.code === "string") code = parsed.code;
      } catch {
        // Non-JSON error body: keep raw text.
      }
      throw new ApiError(res.status, `HTTP ${res.status}: ${message}`, code);
    }
    return (await res.json()) as T;
  }

  async getHealth(): Promise<HealthDetailed> {
    const data = await this.request<unknown>("/api/v1/health");
    return parseHealthDetailed(data);
  }

  async listAgents(): Promise<AgentProfile[]> {
    const data = await this.request<{ agents?: unknown }>("/api/v1/agents");
    return parseAgentProfiles(data.agents ?? []);
  }

  async getModelOptions(
    profileSlug?: string,
    opts?: { refresh?: boolean; includeUnconfigured?: boolean },
  ): Promise<ModelOptionsResponse> {
    const key = `${profileSlug ?? ""}|${opts?.includeUnconfigured === false ? "auth-only" : "all"}`;
    if (opts?.refresh) this.modelOptionsCache.delete(key);
    let pending = this.modelOptionsCache.get(key);
    if (!pending) {
      const params = new URLSearchParams();
      if (profileSlug) params.set("profile", profileSlug);
      if (opts?.refresh) params.set("refresh", "true");
      if (opts?.includeUnconfigured !== undefined) params.set("includeUnconfigured", String(opts.includeUnconfigured));
      const qs = params.toString();
      pending = this.request<ModelOptionsResponse>(`/api/v1/models/options${qs ? `?${qs}` : ""}`);
      this.modelOptionsCache.set(key, pending);
      // A failed fetch must not poison the cache for the session.
      pending.catch(() => {
        if (this.modelOptionsCache.get(key) === pending) this.modelOptionsCache.delete(key);
      });
    }
    return pending;
  }

  async setAgentModel(slug: string, payload: { model: string; provider?: string }): Promise<AgentProfile> {
    const updated = await this.request<AgentProfile>(`/api/v1/agents/${encodeURIComponent(slug)}/model`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    // The saved model/provider changes what options mark as current.
    // Cache keys are `${slug}|all|auth-only` (see getModelOptions).
    this.modelOptionsCache.delete(`${slug}|all`);
    this.modelOptionsCache.delete(`${slug}|auth-only`);
    this.modelOptionsCache.delete("|all");
    this.modelOptionsCache.delete("|auth-only");
    return updated;
  }

  createRun(input: CreateRunInput): Promise<RunStatus> {
    return this.request<RunStatus>("/api/v1/runs", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async *streamRunEvents(
    profileSlug: string,
    runId: string,
    signal?: AbortSignal,
  ): AsyncGenerator<RunEvent, void, void> {
    const token = await this.getToken();
    const headers: Record<string, string> = { Accept: "text/event-stream" };
    if (token) headers.Authorization = `Bearer ${token}`;

    const url = `${this.baseUrl}/api/v1/runs/${encodeURIComponent(runId)}/events?profile=${encodeURIComponent(profileSlug)}`;
    const res = await fetch(url, { headers, signal });
    if (!res.ok || !res.body) {
      throw new Error(`SSE stream failed with HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    // Detect-only runtime validation: warn once per stream on schema drift,
    // always yield the raw event (identical to pre-validation behavior).
    const runEventSchema = await loadSchemas()
      .then((m) => m.RunEventSchema)
      .catch(() => null);
    let warnedInvalidEvent = false;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const dataLines = frame
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim());
          if (dataLines.length === 0) continue;
          try {
            const raw: unknown = JSON.parse(dataLines.join("\n"));
            if (runEventSchema && !warnedInvalidEvent) {
              const parsed = runEventSchema.safeParse(raw);
              if (!parsed.success) {
                warnedInvalidEvent = true;
                console.warn("[hermes365] RunEvent validation failed; yielding raw event", parsed.error.issues);
              }
            }
            yield raw as RunEvent;
          } catch {
            // Skip non-JSON keepalive comments
          }
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }

  async listApprovals(): Promise<ApprovalRequest[]> {
    const data = await this.request<{ approvals: ApprovalRequest[] }>("/api/v1/approvals");
    return data.approvals;
  }

  decideApproval(id: string, input: ApprovalDecisionInput): Promise<ApprovalRequest> {
    return this.request<ApprovalRequest>(`/api/v1/approvals/${encodeURIComponent(id)}/decide`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async listAuditEvents(): Promise<AuditEventDto[]> {
    const data = await this.request<{ events: AuditEventDto[] }>("/api/v1/audit");
    return data.events;
  }

  /** Paginated, server-filtered audit page with honest total (audit PROD-2). */
  async listAuditEventsPage(params?: {
    limit?: number;
    offset?: number;
    outcome?: string;
    action?: string;
    actorOid?: string;
    since?: string;
  }): Promise<{ events: AuditEventDto[]; total: number }> {
    const qs = new URLSearchParams();
    if (params?.limit) qs.set("limit", String(params.limit));
    if (params?.offset) qs.set("offset", String(params.offset));
    if (params?.outcome && params.outcome !== "all") qs.set("outcome", params.outcome);
    if (params?.action) qs.set("action", params.action);
    if (params?.actorOid) qs.set("actorOid", params.actorOid);
    if (params?.since) qs.set("since", params.since);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const data = await this.request<{ events: AuditEventDto[]; total?: number }>(`/api/v1/audit${suffix}`);
    return { events: data.events, total: data.total ?? data.events.length };
  }

  async listProjects(): Promise<ProjectContext[]> {
    const data = await this.request<{ projects?: unknown }>("/api/v1/projects");
    return parseProjectContexts(data.projects ?? []);
  }

  async importHermesProjects(): Promise<ProjectContext[]> {
    const data = await this.request<{ projects: ProjectContext[] }>("/api/v1/projects/import-hermes", {
      method: "POST",
    });
    return data.projects;
  }

  async getProjectKanban(projectId: string): Promise<{ boardSlug: string | null; tasks: KanbanTaskDto[] }> {
    return this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/kanban`);
  }

  async listKanbanBoards(
    projectId: string,
  ): Promise<Array<{ slug: string; name: string; projectId: string | null; current: boolean }>> {
    const data = await this.request<{
      boards: Array<{ slug: string; name: string; projectId: string | null; current: boolean }>;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/kanban/boards`);
    return data.boards;
  }

  async createKanbanTask(
    projectId: string,
    payload: {
      title: string;
      body?: string;
      assignee?: string;
      priority?: number;
      parents?: string[];
      triage?: boolean;
      workspace?: string;
      goal?: boolean;
      goalMaxTurns?: number;
    },
  ): Promise<void> {
    await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  /** Streams discussion turns live via ?stream=1 SSE; resolves with the full result. */
  async runProjectDiscussionStream(
    projectId: string,
    payload: { topic: string; participants: string[]; rounds?: number },
    onTurn: (turn: DiscussionResultDto["turns"][number]) => void,
    signal?: AbortSignal,
  ): Promise<DiscussionResultDto> {
    const token = await this.getToken();
    const headers = new Headers({ Accept: "text/event-stream" });
    if (token) headers.set("Authorization", `Bearer ${token}`);
    headers.set("Content-Type", "application/json");
    const res = await fetch(`${this.baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/discussions?stream=1`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      let message = text || res.statusText;
      try {
        const parsed = JSON.parse(text) as { error?: unknown };
        if (typeof parsed.error === "string") message = parsed.error;
      } catch {
        // Non-JSON error body: keep the raw text.
      }
      throw new ApiError(res.status, message);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let result: DiscussionResultDto | null = null;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const frames = buf.split(/\r?\n\r?\n/);
        buf = frames.pop() ?? "";
        for (const frame of frames) {
          const eventLine = frame.split(/\r?\n/).find((l) => l.startsWith("event:"));
          const dataLine = frame.split(/\r?\n/).find((l) => l.startsWith("data:"));
          if (!eventLine || !dataLine) continue;
          const eventType = eventLine.slice(6).trim();
          try {
            const data = JSON.parse(dataLine.slice(5).trim()) as Record<string, unknown>;
            if (eventType === "turn" && isDiscussionTurn(data.turn)) {
              onTurn(data.turn);
            } else if (eventType === "completed") {
              if (!isDiscussionResult(data.result)) {
                throw new ApiError(502, "Discussion stream ended with a malformed result");
              }
              result = data.result;
            } else if (eventType === "failed") {
              throw new ApiError(502, typeof data.error === "string" ? data.error : "Discussion stream failed");
            }
          } catch (err) {
            if (err instanceof ApiError) throw err;
            // Ignore malformed frames.
          }
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    if (!result) throw new ApiError(502, "Discussion stream ended without a result");
    return result;
  }

  async postDiscussionToChannel(projectId: string, discussionId: string): Promise<{ ok: boolean }> {
    return this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/discussions/${encodeURIComponent(discussionId)}/post-to-channel`,
      { method: "POST" },
    );
  }

  async upsertProject(project: Partial<ProjectContext> & { slug: string; name: string }): Promise<ProjectContext> {
    return this.request<ProjectContext>("/api/v1/projects", {
      method: "POST",
      body: JSON.stringify(project),
    });
  }

  async listDecisions(
    projectId: string,
  ): Promise<Array<{ id: string; title: string; rationale: string; sourceUrl: string | null; createdAt: string }>> {
    const data = await this.request<{
      decisions: Array<{ id: string; title: string; rationale: string; sourceUrl: string | null; createdAt: string }>;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/decisions`);
    return data.decisions;
  }

  async recordDecision(
    projectId: string,
    payload: { title: string; rationale: string; sourceUrl?: string },
  ): Promise<void> {
    await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/decisions`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async listJobs(
    profile?: string,
    opts?: { includeDisabled?: boolean },
  ): Promise<{ profile: string; jobs: Array<Record<string, unknown>> }> {
    const params = new URLSearchParams();
    if (profile) params.set("profile", profile);
    if (opts?.includeDisabled) params.set("includeDisabled", "true");
    const qs = params.toString();
    return this.request(`/api/v1/jobs${qs ? `?${qs}` : ""}`);
  }

  /** Cron CLI listing (stdout passthrough; HTTP jobs API remains authoritative). */
  async cronList(all = false): Promise<{ stdout: string }> {
    return this.request(`/api/v1/cron/list${all ? "?all=true" : ""}`);
  }

  /** Stop a job's live run without touching its schedule (owner). */
  async cronCancel(jobId: string, reason?: string): Promise<{ ok: boolean; output: string }> {
    return this.request(`/api/v1/cron/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  }

  async cronIncidentAck(incidentId: string): Promise<{ ok: boolean; output: string }> {
    return this.request(`/api/v1/cron/incidents/${encodeURIComponent(incidentId)}/ack`, { method: "POST", body: "{}" });
  }

  async cronNotepad(jobId: string, action: "get" | "list" = "list", key?: string): Promise<{ stdout: string }> {
    const params = new URLSearchParams({ action });
    if (key) params.set("key", key);
    return this.request(`/api/v1/cron/jobs/${encodeURIComponent(jobId)}/notepad?${params.toString()}`);
  }

  async cronNotepadWrite(
    jobId: string,
    payload: { action: "set" | "delete"; key?: string; value?: string },
  ): Promise<{ ok: boolean; output: string }> {
    return this.request(`/api/v1/cron/jobs/${encodeURIComponent(jobId)}/notepad`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  // ── Hermes diagnostics (owner; CLI-bridged stdout/JSON passthroughs) ──
  async hermesUsage(provider?: string): Promise<{ usage: unknown; raw: string; exitCode: number }> {
    const q = provider ? `?provider=${encodeURIComponent(provider)}` : "";
    return this.request(`/api/v1/system/hermes/usage${q}`);
  }

  async hermesInsights(params?: { days?: number; source?: string }): Promise<{ stdout: string }> {
    const qs = new URLSearchParams();
    if (params?.days !== undefined) qs.set("days", String(params.days));
    if (params?.source) qs.set("source", params.source);
    const s = qs.toString();
    return this.request(`/api/v1/system/hermes/insights${s ? `?${s}` : ""}`);
  }

  async hermesLogs(params?: {
    log?: string;
    lines?: number;
    level?: string;
    session?: string;
    since?: string;
    component?: string;
  }): Promise<{ stdout: string }> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined) qs.set(k, String(v));
    const s = qs.toString();
    return this.request(`/api/v1/system/hermes/logs${s ? `?${s}` : ""}`);
  }

  async hermesDoctor(): Promise<{ stdout: string }> {
    return this.request("/api/v1/system/hermes/doctor");
  }

  async hermesStatus(deep = false): Promise<{ stdout: string }> {
    return this.request(`/api/v1/system/hermes/status${deep ? "?deep=true" : ""}`);
  }

  async hermesMonitoring(): Promise<{ stdout: string }> {
    return this.request("/api/v1/system/hermes/monitoring");
  }

  async hermesGatewayEnsure(): Promise<{ stdout: string; exitCode: number; ready: boolean }> {
    return this.request("/api/v1/system/hermes/gateway-ensure", { method: "POST", body: "{}" });
  }

  async hermesGatewayStatus(): Promise<{ stdout: string }> {
    return this.request("/api/v1/system/hermes/gateway-status");
  }

  async hermesGatewayList(): Promise<{ stdout: string }> {
    return this.request("/api/v1/system/hermes/gateway-list");
  }

  async hermesPlugins(): Promise<{ stdout: string }> {
    return this.request("/api/v1/system/hermes/plugins");
  }

  async hermesPlugin(name: string): Promise<{ stdout: string }> {
    return this.request(`/api/v1/system/hermes/plugins/${encodeURIComponent(name)}`);
  }

  async hermesPluginCapabilities(name?: string): Promise<{ stdout: string }> {
    const q = name ? `?name=${encodeURIComponent(name)}` : "";
    return this.request(`/api/v1/system/hermes/plugins-capabilities${q}`);
  }

  async approvalsSuggestions(params?: {
    days?: number;
    minCount?: number;
    limit?: number;
  }): Promise<{ suggestions: unknown; raw: string; exitCode: number }> {
    const qs = new URLSearchParams();
    if (params?.days !== undefined) qs.set("days", String(params.days));
    if (params?.minCount !== undefined) qs.set("minCount", String(params.minCount));
    if (params?.limit !== undefined) qs.set("limit", String(params.limit));
    const s = qs.toString();
    return this.request(`/api/v1/system/hermes/approvals/suggestions${s ? `?${s}` : ""}`);
  }

  /** Dry-run approval verdict; never executes the command. */
  async approvalsTest(payload: {
    command: string;
    envType?: string;
  }): Promise<{ verdict: string; exitCode: number; detail: unknown; raw: string }> {
    return this.request("/api/v1/system/hermes/approvals/test", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async skillsCatalogSearch(q: string, limit?: number): Promise<{ stdout: string }> {
    const params = new URLSearchParams({ q });
    if (limit !== undefined) params.set("limit", String(limit));
    return this.request(`/api/v1/system/hermes/skills/search?${params.toString()}`);
  }

  async skillsInspect(identifier: string): Promise<{ stdout: string }> {
    return this.request(`/api/v1/system/hermes/skills/inspect?identifier=${encodeURIComponent(identifier)}`);
  }

  async skillsCheck(name?: string): Promise<{ stdout: string }> {
    const q = name ? `?name=${encodeURIComponent(name)}` : "";
    return this.request(`/api/v1/system/hermes/skills/check${q}`);
  }

  async skillsCliList(params?: {
    profile?: string;
    source?: string;
    enabledOnly?: boolean;
  }): Promise<{ stdout: string }> {
    const qs = new URLSearchParams();
    if (params?.profile) qs.set("profile", params.profile);
    if (params?.source) qs.set("source", params.source);
    if (params?.enabledOnly) qs.set("enabledOnly", "true");
    const s = qs.toString();
    return this.request(`/api/v1/system/hermes/skills/list${s ? `?${s}` : ""}`);
  }

  async hermesProfiles(): Promise<{ stdout: string }> {
    return this.request("/api/v1/system/hermes/profiles");
  }

  async hermesProfile(slug: string): Promise<{ stdout: string }> {
    return this.request(`/api/v1/system/hermes/profiles/${encodeURIComponent(slug)}`);
  }

  async createHermesProfile(payload: {
    profileName: string;
    description?: string;
    noSkills?: boolean;
    noAlias?: boolean;
  }): Promise<{ ok: boolean; output: string }> {
    return this.request("/api/v1/system/hermes/profiles", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async describeHermesProfile(slug: string, text: string): Promise<{ ok: boolean; output: string }> {
    return this.request(`/api/v1/system/hermes/profiles/${encodeURIComponent(slug)}/describe`, {
      method: "POST",
      body: JSON.stringify({ text }),
    });
  }

  async sessionsStats(profileSlug: string): Promise<{ stdout: string }> {
    return this.request(`/api/v1/agents/${encodeURIComponent(profileSlug)}/sessions/stats`);
  }

  /** Downloads a session export (JSONL/trace text) as a browser Blob. */
  async exportSessionsText(
    profileSlug: string,
    params?: { format?: "jsonl" | "trace"; sessionId?: string },
  ): Promise<{ text: string; truncated: boolean }> {
    const qs = new URLSearchParams();
    if (params?.format) qs.set("format", params.format);
    if (params?.sessionId) qs.set("sessionId", params.sessionId);
    const s = qs.toString();
    const token = await this.getToken();
    const headers = new Headers();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const res = await fetch(
      `${this.baseUrl}/api/v1/agents/${encodeURIComponent(profileSlug)}/sessions/export${s ? `?${s}` : ""}`,
      { headers, signal: AbortSignal.timeout(120_000) },
    );
    if (!res.ok) throw new ApiError(res.status, `Session export failed with HTTP ${res.status}`);
    return { text: await res.text(), truncated: res.headers.get("X-Hermes365-Truncated") === "true" };
  }

  /** Filtered per-run token-usage ledger rows (owner; newest first). */
  async getTokenUsageLedger(params: { profileSlug?: string; projectId?: string; limit?: number }): Promise<{
    runs: Array<{
      runId: string;
      profileSlug: string;
      projectId: string | null;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      reasoningTokens: number;
      recordedAt: string;
    }>;
    count: number;
  }> {
    const qs = new URLSearchParams();
    if (params.profileSlug) qs.set("profileSlug", params.profileSlug);
    if (params.projectId) qs.set("projectId", params.projectId);
    if (params.limit) qs.set("limit", String(params.limit));
    return this.request(`/api/v1/system/token-usage?${qs.toString()}`);
  }

  /** Cron scheduler status (CLI stdout passthrough). */
  async cronStatus(): Promise<{ stdout: string }> {
    return this.request("/api/v1/cron/status");
  }

  /** Cron execution history (CLI stdout passthrough), optionally per job. */
  async cronRuns(jobId?: string, limit = 50): Promise<{ stdout: string }> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (jobId) params.set("jobId", jobId);
    return this.request(`/api/v1/cron/runs?${params.toString()}`);
  }

  /** Cron failure incidents (CLI stdout passthrough), optionally by state. */
  async cronIncidents(state?: string): Promise<{ stdout: string }> {
    const q = state ? `?state=${encodeURIComponent(state)}` : "";
    return this.request(`/api/v1/cron/incidents${q}`);
  }

  /** Cron health check (CLI stdout passthrough). */
  async cronDoctor(): Promise<{ stdout: string }> {
    return this.request("/api/v1/cron/doctor");
  }

  async controlJob(
    jobId: string,
    action: "pause" | "resume" | "run",
    profileSlug?: string,
    opts?: { prompt?: string },
  ): Promise<void> {
    await this.request(`/api/v1/jobs/${encodeURIComponent(jobId)}/${action}`, {
      method: "POST",
      body: JSON.stringify({ profileSlug, prompt: opts?.prompt }),
    });
  }

  async steerRun(runId: string, profileSlug: string, message: string): Promise<void> {
    await this.request(`/api/v1/runs/${encodeURIComponent(runId)}/steer`, {
      method: "POST",
      body: JSON.stringify({ profileSlug, message }),
    });
  }

  async stopRun(runId: string, profileSlug: string): Promise<void> {
    await this.request(`/api/v1/runs/${encodeURIComponent(runId)}/stop`, {
      method: "POST",
      body: JSON.stringify({ profileSlug }),
    });
  }

  /** Single-run poll (GET /api/v1/runs/:runId): gateway run object verbatim. */
  async getRun(runId: string, profileSlug?: string): Promise<Record<string, unknown>> {
    const q = profileSlug ? `?profile=${encodeURIComponent(profileSlug)}` : "";
    return this.request(`/api/v1/runs/${encodeURIComponent(runId)}${q}`);
  }

  async pauseOrResumeSystem(action: "pause" | "resume"): Promise<void> {
    await this.request(`/api/v1/system/${action}`, { method: "POST" });
  }

  async triggerBackup(): Promise<{ ok: boolean; backupPath: string }> {
    return this.request("/api/v1/system/backup", { method: "POST" });
  }

  async getSystemMetrics(): Promise<SystemMetricsDto> {
    return this.request<SystemMetricsDto>("/api/v1/system/metrics");
  }

  async restartIntegrationService(): Promise<{ ok: boolean; restarting: boolean; message: string }> {
    return this.request("/api/v1/system/restart", {
      method: "POST",
      body: JSON.stringify({ confirmed: true }),
    });
  }

  async restartHermesGateway(): Promise<{ ok: boolean; output?: string }> {
    return this.request("/api/v1/system/restart-gateway", {
      method: "POST",
      body: JSON.stringify({ confirmed: true }),
    });
  }

  async getSystemLogs(opts?: {
    level?: "debug" | "info" | "warn" | "error";
    limit?: number;
    correlationId?: string;
  }): Promise<{ logs: RedactedLogEntryDto[]; count: number; minLevel: string }> {
    const qs = new URLSearchParams();
    if (opts?.level) qs.set("level", opts.level);
    if (opts?.limit !== undefined) qs.set("limit", String(opts.limit));
    if (opts?.correlationId) qs.set("correlationId", opts.correlationId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.request(`/api/v1/system/logs${suffix}`);
  }

  async getProjectByChannel(channelId: string): Promise<ProjectContext | null> {
    try {
      return await this.request<ProjectContext>(`/api/v1/projects/by-channel/${encodeURIComponent(channelId)}`);
    } catch {
      return null;
    }
  }

  async listSessions(
    profileSlug: string,
    opts?: { limit?: number; offset?: number; title?: string; includeHidden?: boolean },
  ): Promise<Array<Record<string, unknown>>> {
    return (await this.listSessionsPage(profileSlug, opts)).sessions;
  }

  async listSessionsPage(
    profileSlug: string,
    opts?: { limit?: number; offset?: number; title?: string; includeHidden?: boolean },
  ): Promise<{ sessions: Array<Record<string, unknown>>; limit: number; offset: number; hasMore: boolean }> {
    const qs = new URLSearchParams();
    if (opts?.limit !== undefined) qs.set("limit", String(opts.limit));
    if (opts?.offset !== undefined) qs.set("offset", String(opts.offset));
    if (opts?.title) qs.set("title", opts.title);
    if (opts?.includeHidden) qs.set("includeHidden", "true");
    const s = qs.toString();
    const data = await this.request<{
      sessions: Array<Record<string, unknown>>;
      limit?: number;
      offset?: number;
      hasMore?: boolean;
    }>(`/api/v1/agents/${encodeURIComponent(profileSlug)}/sessions${s ? `?${s}` : ""}`);
    return {
      sessions: data.sessions ?? [],
      limit: data.limit ?? data.sessions?.length ?? 0,
      offset: data.offset ?? 0,
      hasMore: data.hasMore ?? false,
    };
  }

  async createSession(
    profileSlug: string,
    payload?: string | { title?: string; model?: string; provider?: string; requireModelLock?: boolean },
  ): Promise<Record<string, unknown>> {
    const body = typeof payload === "string" ? { title: payload } : (payload ?? {});
    return this.request(`/api/v1/agents/${encodeURIComponent(profileSlug)}/sessions`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  async searchSessionContent(
    profileSlug: string,
    q: string,
    offset = 0,
  ): Promise<{
    hits: Array<{ sessionId: string; snippet: string }>;
    scanned: number;
    failures: number;
    truncated: boolean;
    total: number;
    nextOffset: number | null;
  }> {
    const offsetQuery = offset > 0 ? `&offset=${offset}` : "";
    return this.request(
      `/api/v1/agents/${encodeURIComponent(profileSlug)}/sessions/search?q=${encodeURIComponent(q)}${offsetQuery}`,
    );
  }

  async getSessionMessages(
    profileSlug: string,
    sessionId: string,
    opts?: { limit?: number; offset?: number; order?: "oldest" | "latest"; includeCompacted?: boolean },
  ): Promise<Array<{ role: string; content: string; timestamp?: string }>> {
    const qs = new URLSearchParams();
    if (opts?.limit !== undefined) qs.set("limit", String(opts.limit));
    if (opts?.offset !== undefined) qs.set("offset", String(opts.offset));
    if (opts?.order) qs.set("order", opts.order);
    if (opts?.includeCompacted !== undefined) qs.set("includeCompacted", String(opts.includeCompacted));
    const s = qs.toString();
    const data = await this.request<{ messages?: Array<{ role: string; content: string; timestamp?: string }> }>(
      `/api/v1/agents/${encodeURIComponent(profileSlug)}/sessions/${encodeURIComponent(sessionId)}/messages${s ? `?${s}` : ""}`,
    );
    return data.messages ?? [];
  }

  async deleteSession(profileSlug: string, sessionId: string): Promise<void> {
    await this.request(`/api/v1/agents/${encodeURIComponent(profileSlug)}/sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    });
  }

  async updateSession(
    profileSlug: string,
    sessionId: string,
    patch: {
      title?: string;
      pinned?: boolean;
      archived?: boolean;
      hidden?: boolean;
      unread?: boolean;
      endReason?: string;
    },
  ): Promise<void> {
    await this.request(`/api/v1/agents/${encodeURIComponent(profileSlug)}/sessions/${encodeURIComponent(sessionId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  }

  async lockSessionModel(
    profileSlug: string,
    sessionId: string,
    model: string,
    opts?: { provider?: string },
  ): Promise<void> {
    await this.request(
      `/api/v1/agents/${encodeURIComponent(profileSlug)}/sessions/${encodeURIComponent(sessionId)}/model`,
      { method: "POST", body: JSON.stringify({ model, provider: opts?.provider }) },
    );
  }

  async forkSession(
    profileSlug: string,
    sessionId: string,
    payload?: { id?: string; title?: string },
  ): Promise<Record<string, unknown>> {
    return this.request(
      `/api/v1/agents/${encodeURIComponent(profileSlug)}/sessions/${encodeURIComponent(sessionId)}/fork`,
      { method: "POST", body: JSON.stringify(payload ?? {}) },
    );
  }

  async listAgentMemory(
    profileSlug: string,
  ): Promise<
    Array<{ name: string; scope: "profile" | "global"; sizeBytes: number; updatedAt: string; content: string }>
  > {
    const data = await this.request<{
      files: Array<{
        name: string;
        scope: "profile" | "global";
        sizeBytes: number;
        updatedAt: string;
        content: string;
      }>;
    }>(`/api/v1/agents/${encodeURIComponent(profileSlug)}/memory`);
    return data.files ?? [];
  }

  async saveAgentMemory(profileSlug: string, fileName: "MEMORY.md" | "USER.md", content: string): Promise<void> {
    await this.request(`/api/v1/agents/${encodeURIComponent(profileSlug)}/memory`, {
      method: "PUT",
      body: JSON.stringify({ fileName, content }),
    });
  }

  async listArtifacts(profileSlug?: string): Promise<
    Array<{
      id: string;
      name: string;
      scope: "profile" | "global";
      profileSlug: string | null;
      extension: string;
      sizeBytes: number;
      updatedAt: string;
      previewable: boolean;
    }>
  > {
    const q = profileSlug ? `?profile=${encodeURIComponent(profileSlug)}` : "";
    const data = await this.request<{
      artifacts: Array<{
        id: string;
        name: string;
        scope: "profile" | "global";
        profileSlug: string | null;
        extension: string;
        sizeBytes: number;
        updatedAt: string;
        previewable: boolean;
      }>;
    }>(`/api/v1/artifacts${q}`);
    return data.artifacts ?? [];
  }

  async getArtifactContent(artifactId: string): Promise<{ name: string; content: string; extension: string }> {
    return this.request(`/api/v1/artifacts/${encodeURIComponent(artifactId)}`);
  }

  async setChiefOfStaff(profileSlug: string): Promise<void> {
    await this.request("/api/v1/config/chief-of-staff", {
      method: "POST",
      body: JSON.stringify({ profileSlug }),
    });
  }

  async listActiveRuns(): Promise<
    Array<{ runId: string; profileSlug: string; projectId: string | null; status: string; startedAt: string }>
  > {
    const data = await this.request<{
      runs: Array<{ runId: string; profileSlug: string; projectId: string | null; status: string; startedAt: string }>;
    }>("/api/v1/runs/active");
    return data.runs ?? [];
  }

  async patchProject(
    projectId: string,
    patch: Partial<{
      name: string;
      description: string;
      status: "active" | "paused" | "archived";
      priority: "low" | "medium" | "high" | "urgent";
      gitRepoPath: string | null;
      localWorkspacePath: string | null;
      sharepointSiteId: string | null;
      plannerPlanId: string | null;
      approvalPolicy: "strict" | "standard" | "high_autonomy";
      chiefAgentSlug: string;
      hermesKanbanBoard: string | null;
    }>,
  ): Promise<ProjectContext> {
    const data = await this.request<{ project: ProjectContext }>(`/api/v1/projects/${encodeURIComponent(projectId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    return data.project;
  }

  async deleteProject(projectId: string): Promise<void> {
    await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}`, { method: "DELETE" });
  }

  async commentKanbanTask(projectId: string, taskId: string, comment: string): Promise<void> {
    await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks/${encodeURIComponent(taskId)}/comment`,
      { method: "POST", body: JSON.stringify({ comment }) },
    );
  }

  async assignKanbanTask(projectId: string, taskId: string, assignee: string): Promise<void> {
    await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks/${encodeURIComponent(taskId)}/assign`,
      { method: "POST", body: JSON.stringify({ assignee }) },
    );
  }

  async decomposeKanbanTask(projectId: string, taskId: string): Promise<void> {
    await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks/${encodeURIComponent(taskId)}/decompose`,
      { method: "POST" },
    );
  }

  async createWorktree(
    projectId: string,
    payload: { branch: string; destPath?: string; createBranch?: boolean },
  ): Promise<{ ok: boolean; destPath: string }> {
    return this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/worktrees`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async getWorktreeDiff(
    projectId: string,
    tree: string,
  ): Promise<{ tree: string; status: string; stat: string; diff: string; truncated: boolean }> {
    return this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/worktrees/diff?tree=${encodeURIComponent(tree)}`,
    );
  }

  /** Post a worktree review verdict card to the bound Teams conversation. */
  async postWorktreeVerdict(
    projectId: string,
    payload: { branchName: string; verdict: "approved" | "changes_requested"; summary?: string },
  ): Promise<{ ok: boolean; verdict: string; kanbanTransitioned?: boolean }> {
    return this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/worktrees/verdict`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async listProjectWorktrees(projectId: string): Promise<Array<Record<string, unknown>>> {
    const data = await this.request<{ worktrees?: Array<Record<string, unknown>> }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/worktrees`,
    );
    return data.worktrees ?? [];
  }

  async listProjectDiscussions(projectId: string): Promise<
    Array<{
      id: string;
      topic: string;
      participants: string[];
      turns: Array<{ profileSlug: string; output: string }>;
      synthesis?: string;
      createdAt: string;
    }>
  > {
    const data = await this.request<{
      discussions: Array<{
        id: string;
        topic: string;
        participants: string[];
        turns: Array<{ profileSlug: string; output: string }>;
        synthesis?: string;
        createdAt: string;
      }>;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/discussions`);
    return data.discussions ?? [];
  }

  async listProjectSharePointFiles(
    projectId: string,
    folderId?: string,
  ): Promise<{
    documents: Array<{ id: string; name: string; webUrl?: string; lastModifiedDateTime?: string; isFolder?: boolean }>;
    truncated: boolean;
  }> {
    const qs = folderId ? `?folder=${encodeURIComponent(folderId)}` : "";
    const data = await this.request<{
      items?: Array<{ id: string; name: string; webUrl?: string; lastModifiedDateTime?: string; isFolder?: boolean }>;
      truncated?: boolean;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/sharepoint${qs}`, {}, GRAPH_SCOPES.sharePoint);
    return { documents: data.items ?? [], truncated: data.truncated === true };
  }

  async deleteDecision(projectId: string, decisionId: string): Promise<void> {
    await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/decisions/${encodeURIComponent(decisionId)}`,
      { method: "DELETE" },
    );
  }

  async searchUsers(
    query: string,
  ): Promise<Array<{ id: string; displayName: string; mail: string; userPrincipalName: string }>> {
    const data = await this.request<{
      users?: Array<{ id: string; displayName: string; mail: string; userPrincipalName: string }>;
    }>(`/api/v1/m365/users/search?q=${encodeURIComponent(query)}`, {}, GRAPH_SCOPES.users);
    return data.users ?? [];
  }

  async listSharePointSites(query?: string): Promise<Array<{ id: string; displayName: string; webUrl: string }>> {
    const q = query?.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
    const data = await this.request<{ sites?: Array<{ id: string; displayName: string; webUrl: string }> }>(
      `/api/v1/m365/sharepoint/sites${q}`,
      {},
      GRAPH_SCOPES.sharePointSites,
    );
    return data.sites ?? [];
  }

  async readProjectSharePointItem(projectId: string, itemId: string): Promise<{ content: string }> {
    return this.request<{ content: string }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/sharepoint/items/${encodeURIComponent(itemId)}`,
      {},
      GRAPH_SCOPES.sharePoint,
    );
  }

  async publishSharePointDocument(projectId: string, fileName: string, content: string): Promise<void> {
    await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/sharepoint/documents`,
      {
        method: "POST",
        body: JSON.stringify({ path: fileName, content, confirmed: true }),
      },
      GRAPH_SCOPES.sharePoint,
    );
  }

  async listPlannerPlans(): Promise<Array<{ id: string; title: string }>> {
    const data = await this.request<{ plans?: Array<{ id: string; title: string }> }>(
      "/api/v1/m365/planner/plans",
      {},
      GRAPH_SCOPES.planner,
    );
    return data.plans ?? [];
  }

  async listPlannerBuckets(planId: string): Promise<Array<{ id: string; name: string }>> {
    const data = await this.request<{ buckets?: Array<{ id: string; name: string }> }>(
      `/api/v1/m365/planner/plans/${encodeURIComponent(planId)}/buckets`,
      {},
      GRAPH_SCOPES.planner,
    );
    return data.buckets ?? [];
  }

  async pushKanbanToPlanner(
    projectId: string,
    planId: string,
    bucketId: string,
    title: string,
    kanbanTaskId: string,
  ): Promise<void> {
    await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/planner/push`,
      {
        method: "POST",
        body: JSON.stringify({ planId, bucketId, title, kanbanTaskId }),
      },
      GRAPH_SCOPES.planner,
    );
  }

  async listUpcomingCalendar(): Promise<{
    events: Array<{ id: string; subject: string; start?: string; end?: string; webLink?: string }>;
    truncated: boolean;
  }> {
    // Server (CalendarEventSummary) returns flat string start/end; tolerate
    // the Graph-native { dateTime } object shape defensively so a server
    // change cannot silently blank every event time again.
    const data = await this.request<{
      events?: Array<{
        id: string;
        subject: string;
        start?: string | { dateTime?: string };
        end?: string | { dateTime?: string };
        webLink?: string;
      }>;
      truncated?: boolean;
    }>("/api/v1/m365/calendar/upcoming", {}, GRAPH_SCOPES.calendar);
    const flat = (v: string | { dateTime?: string } | undefined) =>
      typeof v === "string" ? v || undefined : v?.dateTime || undefined;
    return {
      events: (data.events ?? []).map((ev) => ({
        id: ev.id,
        subject: ev.subject,
        start: flat(ev.start),
        end: flat(ev.end),
        webLink: ev.webLink,
      })),
      truncated: data.truncated === true,
    };
  }

  async createOutlookDraft(
    projectId: string,
    subject: string,
    body: string,
    toRecipients: string[],
  ): Promise<{ draftId?: string; webLink?: string | null }> {
    return this.request<{ draftId?: string; webLink?: string | null }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/outlook/draft`,
      {
        method: "POST",
        body: JSON.stringify({ subject, bodyText: body, toRecipients }),
      },
      GRAPH_SCOPES.outlook,
    );
  }

  async sendTeamsActivityNotification(payload: {
    topicValue: string;
    previewText: string;
    webUrl: string;
  }): Promise<void> {
    await this.request(
      "/api/v1/m365/teams/activity-notification",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      GRAPH_SCOPES.teamsActivity,
    );
  }

  async exportAuditCsv(limit = 1000): Promise<Blob> {
    const token = await this.getToken();
    const headers = new Headers();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const res = await fetch(`${this.baseUrl}/api/v1/audit?format=csv&limit=${limit}`, {
      headers,
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new ApiError(res.status, `Audit export failed with HTTP ${res.status}`);
    return res.blob();
  }

  async listBackups(): Promise<Array<{ file: string; bytes: number; modifiedAt: string }>> {
    const data = await this.request<{ backups: Array<{ file: string; bytes: number; modifiedAt: string }> }>(
      "/api/v1/system/backups",
    );
    return data.backups;
  }

  async restoreBackup(backupFile: string): Promise<void> {
    await this.request("/api/v1/system/restore", {
      method: "POST",
      body: JSON.stringify({ backupFile, confirmed: true }),
    });
  }

  async listPrincipals(): Promise<
    Array<{ entraOid: string; tenantId: string; displayName: string; email: string; role: string; createdAt: string }>
  > {
    const data = await this.request<{
      principals: Array<{
        entraOid: string;
        tenantId: string;
        displayName: string;
        email: string;
        role: string;
        createdAt: string;
      }>;
    }>("/api/v1/principals");
    return data.principals ?? [];
  }

  async upsertPrincipal(payload: {
    entraOid: string;
    displayName: string;
    email: string;
    role: "owner" | "collaborator" | "viewer";
  }): Promise<void> {
    await this.request("/api/v1/principals", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async deletePrincipal(oid: string): Promise<void> {
    await this.request(`/api/v1/principals/${encodeURIComponent(oid)}`, { method: "DELETE" });
  }

  async testProactivePing(): Promise<{ ok: boolean; conversationId: string }> {
    return this.request("/api/v1/teams/test-proactive", { method: "POST" });
  }

  async clarifyRun(
    runId: string,
    profileSlug: string,
    answer: string,
    opts?: { requestId?: string; executionGeneration?: number },
  ): Promise<void> {
    await this.request(`/api/v1/runs/${encodeURIComponent(runId)}/clarify`, {
      method: "POST",
      body: JSON.stringify({
        profileSlug,
        answer,
        requestId: opts?.requestId,
        executionGeneration: opts?.executionGeneration,
      }),
    });
  }

  async kanbanTaskAction(
    projectId: string,
    taskId: string,
    action: string,
    body: Record<string, unknown> = {},
  ): Promise<{ ok: boolean; output?: string }> {
    return this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks/${encodeURIComponent(taskId)}/${encodeURIComponent(action)}`,
      { method: "POST", body: JSON.stringify(body) },
    );
  }

  async specifyKanbanTask(projectId: string, taskId: string): Promise<{ ok: boolean; output?: string }> {
    return this.kanbanTaskAction(projectId, taskId, "specify");
  }

  async editKanbanTask(
    projectId: string,
    taskId: string,
    fields: { title?: string; body?: string; priority?: number; result?: string; summary?: string; metadata?: string },
  ): Promise<void> {
    await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      body: JSON.stringify(fields),
    });
  }

  async getKanbanStats(projectId: string): Promise<{ boardSlug: string | null; stats: unknown }> {
    return this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/kanban/stats`);
  }

  /** Full CLI task detail (GET …/kanban/tasks/:taskId → { output }). */
  async getKanbanTaskDetail(projectId: string, taskId: string): Promise<{ output: string }> {
    return this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks/${encodeURIComponent(taskId)}`);
  }

  /** Structured task detail ({task, comments, events, runs, parents, children}). */
  async getKanbanTaskDetailJson(projectId: string, taskId: string): Promise<Record<string, unknown>> {
    const data = await this.request<{ detail?: Record<string, unknown>; output?: string }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks/${encodeURIComponent(taskId)}?format=json`,
    );
    return data.detail ?? { raw: data.output ?? "" };
  }

  async listKanbanAssignees(projectId: string): Promise<KanbanAssigneeDto[]> {
    const data = await this.request<{ assignees?: KanbanAssigneeDto[] }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/assignees`,
    );
    return data.assignees ?? [];
  }

  async getKanbanDiagnostics(projectId: string, opts?: { severity?: string; taskId?: string }): Promise<unknown> {
    const qs = new URLSearchParams();
    if (opts?.severity) qs.set("severity", opts.severity);
    if (opts?.taskId) qs.set("task", opts.taskId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const data = await this.request<{ diagnostics?: unknown }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/diagnostics${suffix}`,
    );
    return data.diagnostics ?? [];
  }

  async dispatchKanbanBoard(
    projectId: string,
    opts?: { dryRun?: boolean; max?: number; failureLimit?: number },
  ): Promise<unknown> {
    const data = await this.request<{ result?: unknown }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/dispatch`,
      { method: "POST", body: JSON.stringify(opts ?? {}) },
    );
    return data.result ?? {};
  }

  async repairKanbanBoard(projectId: string): Promise<unknown> {
    const data = await this.request<{ result?: unknown }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/repair`,
      { method: "POST", body: "{}" },
    );
    return data.result ?? {};
  }

  async gcKanbanBoard(projectId: string): Promise<unknown> {
    const data = await this.request<{ result?: unknown }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/gc`,
      { method: "POST", body: "{}" },
    );
    return data.result ?? {};
  }

  async createKanbanBoard(
    projectId: string,
    payload: {
      slug: string;
      name?: string;
      description?: string;
      icon?: string;
      color?: string;
      defaultWorkdir?: string;
    },
  ): Promise<void> {
    await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/kanban/boards`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async renameKanbanBoard(projectId: string, boardSlug: string, name: string): Promise<void> {
    await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/boards/${encodeURIComponent(boardSlug)}/rename`,
      { method: "POST", body: JSON.stringify({ name }) },
    );
  }

  async setKanbanBoardWorkdir(projectId: string, boardSlug: string, path?: string): Promise<void> {
    await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/boards/${encodeURIComponent(boardSlug)}/set-default-workdir`,
      { method: "POST", body: JSON.stringify(path ? { path } : {}) },
    );
  }

  async archiveKanbanBoard(projectId: string, boardSlug: string): Promise<void> {
    await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/boards/${encodeURIComponent(boardSlug)}/archive`,
      { method: "POST", body: "{}" },
    );
  }

  async exportKanbanBoard(projectId: string, boardSlug: string, path: string): Promise<void> {
    await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/boards/${encodeURIComponent(boardSlug)}/export`,
      { method: "POST", body: JSON.stringify({ path }) },
    );
  }

  async importKanbanBoard(projectId: string, path: string, asSlug?: string): Promise<void> {
    await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/kanban/boards/import`, {
      method: "POST",
      body: JSON.stringify(asSlug ? { path, asSlug, confirmed: true } : { path, confirmed: true }),
    });
  }

  private kanbanTaskPath(projectId: string, taskId: string, suffix = ""): string {
    return `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks/${encodeURIComponent(taskId)}${suffix}`;
  }

  async getKanbanTaskContext(projectId: string, taskId: string): Promise<{ output: string }> {
    return this.request(this.kanbanTaskPath(projectId, taskId, "/context"));
  }

  async getKanbanTaskLog(projectId: string, taskId: string, tailBytes = 65536): Promise<{ output: string }> {
    return this.request(this.kanbanTaskPath(projectId, taskId, `/log?tail=${tailBytes}`));
  }

  async listKanbanAttachments(projectId: string, taskId: string): Promise<unknown> {
    const data = await this.request<{ attachments?: unknown }>(this.kanbanTaskPath(projectId, taskId, "/attachments"));
    return data.attachments ?? [];
  }

  async attachKanbanTask(
    projectId: string,
    taskId: string,
    payload: { path: string; name?: string; contentType?: string; author?: string },
  ): Promise<void> {
    await this.request(this.kanbanTaskPath(projectId, taskId, "/attachments"), {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async removeKanbanAttachment(projectId: string, attachmentId: string): Promise<void> {
    await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/attachments/${encodeURIComponent(attachmentId)}`,
      { method: "DELETE" },
    );
  }

  async reclaimKanbanTask(projectId: string, taskId: string, reason?: string): Promise<void> {
    await this.request(this.kanbanTaskPath(projectId, taskId, "/reclaim"), {
      method: "POST",
      body: JSON.stringify(reason ? { reason } : {}),
    });
  }

  async reassignKanbanTask(
    projectId: string,
    taskId: string,
    payload: { assignee: string; reclaim?: boolean; reason?: string },
  ): Promise<void> {
    await this.request(this.kanbanTaskPath(projectId, taskId, "/reassign"), {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async completeKanbanTask(
    projectId: string,
    taskId: string,
    opts?: { result?: string; summary?: string; metadata?: string; force?: boolean },
  ): Promise<void> {
    await this.request(this.kanbanTaskPath(projectId, taskId, "/complete"), {
      method: "POST",
      body: JSON.stringify(opts ?? {}),
    });
  }

  async batchKanbanTasks(
    projectId: string,
    payload: {
      action: "complete" | "archive";
      taskIds: string[];
      result?: string;
      summary?: string;
      metadata?: string;
      force?: boolean;
    },
  ): Promise<void> {
    await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks/batch`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async listKanbanNotify(projectId: string, taskId: string): Promise<unknown> {
    const data = await this.request<{ subscriptions?: unknown }>(this.kanbanTaskPath(projectId, taskId, "/notify"));
    return data.subscriptions ?? [];
  }

  async subscribeKanbanNotify(
    projectId: string,
    taskId: string,
    payload: {
      platform: string;
      chatId: string;
      threadId?: string;
      userId?: string;
      chatType?: string;
      deliveryMode?: string;
    },
  ): Promise<void> {
    await this.request(this.kanbanTaskPath(projectId, taskId, "/notify-subscribe"), {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async unsubscribeKanbanNotify(
    projectId: string,
    taskId: string,
    payload: { platform: string; chatId: string; threadId?: string },
  ): Promise<void> {
    await this.request(this.kanbanTaskPath(projectId, taskId, "/notify-unsubscribe"), {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async transitionKanbanTask(
    projectId: string,
    taskId: string,
    action: "complete" | "block" | "unblock" | "request-review",
  ): Promise<void> {
    await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks/${encodeURIComponent(taskId)}/${action}`,
      { method: "POST" },
    );
  }

  async launchKanbanSwarm(
    projectId: string,
    payload: {
      goal: string;
      verifier: string;
      synthesizer: string;
      workers?: Array<{ profile: string; title: string; skills?: string[] }>;
    },
  ): Promise<void> {
    await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/kanban/swarm`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async createJob(payload: {
    profileSlug?: string;
    name: string;
    schedule: string;
    prompt: string;
    deliver?: string;
    skills?: string[];
    repeat?: number;
    paused?: boolean;
    pausedReason?: string;
  }): Promise<void> {
    await this.request("/api/v1/jobs", { method: "POST", body: JSON.stringify(payload) });
  }

  /** Hermes-side project creation + mirror sync (owner). */
  async createHermesProject(payload: {
    name: string;
    slug?: string;
    folders?: string[];
    primary?: string;
    description?: string;
    board?: string;
    use?: boolean;
  }): Promise<{ ok: boolean; output: string }> {
    return this.request("/api/v1/projects/hermes", { method: "POST", body: JSON.stringify(payload) });
  }

  /** Hermes-side project operations incl. bind-board (owner). */
  async hermesProjectOps(
    projectId: string,
    payload: {
      action: "add-folder" | "remove-folder" | "rename" | "set-primary" | "archive" | "restore" | "use" | "bind-board";
      path?: string;
      label?: string;
      primary?: boolean;
      name?: string;
      boardSlug?: string | null;
    },
  ): Promise<{ ok: boolean; output: string }> {
    return this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/hermes-ops`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async pruneWorktrees(
    projectId: string,
    payload: { dryRun?: boolean; olderThanDays?: number; treesOnly?: boolean; branchesOnly?: boolean },
  ): Promise<{ ok: boolean; dryRun: boolean; plan: unknown; output: string }> {
    return this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/worktrees/prune`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async restoreWorktree(
    projectId: string,
    payload: { name: string; path?: string },
  ): Promise<{ ok: boolean; output: string }> {
    return this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/worktrees/restore`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async getJob(jobId: string, profile?: string): Promise<Record<string, unknown>> {
    const q = profile ? `?profile=${encodeURIComponent(profile)}` : "";
    return this.request<Record<string, unknown>>(`/api/v1/jobs/${encodeURIComponent(jobId)}${q}`);
  }

  async deleteJob(jobId: string, profile?: string): Promise<void> {
    const q = profile ? `?profile=${encodeURIComponent(profile)}` : "";
    await this.request(`/api/v1/jobs/${encodeURIComponent(jobId)}${q}`, { method: "DELETE" });
  }

  async updateJob(
    jobId: string,
    profile: string | undefined,
    patch: {
      name?: string;
      schedule?: string;
      prompt?: string;
      deliver?: string;
      skills?: string[];
      repeat?: number;
      enabled?: boolean;
    },
  ): Promise<void> {
    await this.request(`/api/v1/jobs/${encodeURIComponent(jobId)}`, {
      method: "PATCH",
      body: JSON.stringify({ profileSlug: profile, ...patch }),
    });
  }

  async installSkill(payload: {
    identifier: string;
    category?: string;
    name?: string;
    confirmed: boolean;
  }): Promise<{ ok: boolean; output?: string }> {
    return this.request("/api/v1/skills/install", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async listSkills(profileSlug?: string): Promise<SkillDto[]> {
    const q = profileSlug ? `?profile=${encodeURIComponent(profileSlug)}` : "";
    const data = await this.request<{ skills: SkillDto[] }>(`/api/v1/skills${q}`);
    return data.skills;
  }

  async getSkillDetail(
    skillSlug: string,
    profileSlug?: string,
  ): Promise<{ slug: string; scope: "global" | "profile"; content: string }> {
    const q = profileSlug ? `?profile=${encodeURIComponent(profileSlug)}` : "";
    return this.request(`/api/v1/skills/${encodeURIComponent(skillSlug)}${q}`);
  }

  async listToolsets(profileSlug: string): Promise<ToolsetDto[]> {
    const data = await this.request<{ data?: ToolsetDto[] }>(
      `/api/v1/agents/${encodeURIComponent(profileSlug)}/toolsets`,
    );
    return data.data ?? [];
  }

  async subscribeSystemEvents(
    onEvent: (type: string, approvalId?: string) => void,
    signal: AbortSignal,
    onConnectionChange?: (state: "connected" | "reconnecting") => void,
  ): Promise<void> {
    let backoffMs = 1_000;
    while (!signal.aborted) {
      let receivedFrame = false;
      try {
        const token = await this.getToken();
        if (!token) {
          // Signed out: don't fire guaranteed-401 fetches into the console
          // every backoff tick. Wait and re-check for a token instead. The
          // stream auto-connects once sign-in provides one.
          onConnectionChange?.("reconnecting");
          await new Promise((r) => setTimeout(r, backoffMs));
          if (!signal.aborted) backoffMs = Math.min(backoffMs * 2, 30_000);
          continue;
        }
        const headers: Record<string, string> = { Accept: "text/event-stream" };
        headers.Authorization = `Bearer ${token}`;
        const res = await fetch(`${this.baseUrl}/api/v1/events`, { headers, signal });
        if (!res.ok || !res.body) throw new ApiError(res.status, `SSE failed with HTTP ${res.status}`);
        onConnectionChange?.("connected");
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        try {
          while (!signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            receivedFrame = true;
            buf += decoder.decode(value, { stream: true });
            const frames = buf.split(/\r?\n\r?\n/);
            buf = frames.pop() ?? "";
            for (const frame of frames) {
              const evLine = frame.split(/\r?\n/).find((l) => l.startsWith("event:"));
              if (!evLine) continue;
              let approvalId: string | undefined;
              const dataLine = frame.split(/\r?\n/).find((l) => l.startsWith("data:"));
              if (dataLine) {
                try {
                  const parsed = JSON.parse(dataLine.slice(5).trim()) as {
                    payload?: { approvalId?: unknown };
                  };
                  if (typeof parsed.payload?.approvalId === "string") {
                    approvalId = parsed.payload.approvalId;
                  }
                } catch {
                  // Non-JSON frames carry no approval id.
                }
              }
              onEvent(evLine.slice(6).trim(), approvalId);
            }
          }
        } finally {
          await reader.cancel().catch(() => undefined);
          reader.releaseLock();
        }
      } catch (err) {
        if (signal.aborted) return;
        onConnectionChange?.("reconnecting");
        if (err instanceof ApiError && err.status === 401) {
          // Signed out: wait longer before retrying (token may appear via sign-in).
          backoffMs = Math.max(backoffMs, 5_000);
        }
      }
      if (signal.aborted) return;
      if (receivedFrame) backoffMs = 1_000;
      await new Promise((r) => setTimeout(r, backoffMs));
      backoffMs = Math.min(backoffMs * 2, 30_000);
    }
  }

  // ── Extended M365 Productivity, Copilot, Meetings, Webhooks & Work IQ ─────

  searchM365(input: {
    query: string;
    entityTypes?: Array<"driveItem" | "listItem" | "site" | "message" | "chatMessage" | "event">;
    size?: number;
  }): Promise<{ total: number; moreResultsAvailable: boolean; hits: Array<Record<string, unknown>> }> {
    return this.request(
      "/api/v1/m365/search",
      { method: "POST", body: JSON.stringify(input) },
      GRAPH_SCOPES.copilotRetrieval,
    );
  }

  listInboxMessages(params: { top?: number; q?: string; unreadOnly?: boolean } = {}): Promise<{
    items: Array<Record<string, unknown>>;
    truncated: boolean;
  }> {
    const qs = new URLSearchParams();
    if (params.top) qs.set("top", String(params.top));
    if (params.q) qs.set("q", params.q);
    if (params.unreadOnly) qs.set("unreadOnly", "true");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.request(`/api/v1/m365/mail/inbox${suffix}`, {}, GRAPH_SCOPES.mailRead);
  }

  readMailMessage(messageId: string): Promise<Record<string, unknown>> {
    return this.request(`/api/v1/m365/mail/messages/${encodeURIComponent(messageId)}`, {}, GRAPH_SCOPES.mailRead);
  }

  createReplyDraft(messageId: string, comment: string, replyAll = false): Promise<Record<string, unknown>> {
    return this.request(
      `/api/v1/m365/mail/messages/${encodeURIComponent(messageId)}/reply-draft`,
      { method: "POST", body: JSON.stringify({ comment, replyAll }) },
      GRAPH_SCOPES.outlook,
    );
  }

  findMeetingTimes(input: {
    attendees: string[];
    durationMinutes?: number;
    startDateTime?: string;
    endDateTime?: string;
  }): Promise<{ suggestions: Array<Record<string, unknown>> }> {
    return this.request(
      "/api/v1/m365/calendar/find-meeting-times",
      { method: "POST", body: JSON.stringify(input) },
      GRAPH_SCOPES.calendarShared,
    );
  }

  createCalendarEvent(input: {
    subject: string;
    startDateTime: string;
    endDateTime: string;
    timeZone?: string;
    bodyText?: string;
    attendees?: string[];
    isOnlineMeeting?: boolean;
    location?: string;
    confirmed: boolean;
  }): Promise<Record<string, unknown>> {
    return this.request(
      "/api/v1/m365/calendar/events",
      { method: "POST", body: JSON.stringify(input) },
      GRAPH_SCOPES.calendarWrite,
    );
  }

  listTodoLists(): Promise<{ lists: Array<{ id: string; displayName: string; wellknownListName: string }> }> {
    return this.request("/api/v1/m365/todo/lists", {}, GRAPH_SCOPES.planner);
  }

  listTodoTasks(listId: string): Promise<{ tasks: Array<Record<string, unknown>> }> {
    return this.request(`/api/v1/m365/todo/lists/${encodeURIComponent(listId)}/tasks`, {}, GRAPH_SCOPES.planner);
  }

  createTodoTask(
    listId: string,
    input: { title: string; bodyText?: string; dueDateTime?: string; importance?: "low" | "normal" | "high" },
  ): Promise<Record<string, unknown>> {
    return this.request(
      `/api/v1/m365/todo/lists/${encodeURIComponent(listId)}/tasks`,
      { method: "POST", body: JSON.stringify(input) },
      GRAPH_SCOPES.planner,
    );
  }

  listOnlineMeetings(joinWebUrl?: string): Promise<{ meetings: Array<Record<string, unknown>> }> {
    const qs = joinWebUrl ? `?joinWebUrl=${encodeURIComponent(joinWebUrl)}` : "";
    return this.request(`/api/v1/m365/meetings${qs}`, {}, GRAPH_SCOPES.meetings);
  }

  listMeetingTranscripts(meetingId: string): Promise<{ transcripts: Array<Record<string, unknown>> }> {
    return this.request(
      `/api/v1/m365/meetings/${encodeURIComponent(meetingId)}/transcripts`,
      {},
      GRAPH_SCOPES.meetingTranscripts,
    );
  }

  listMeetingAiInsights(meetingId: string): Promise<{ insights: Array<Record<string, unknown>> }> {
    return this.request(
      `/api/v1/m365/meetings/${encodeURIComponent(meetingId)}/ai-insights`,
      {},
      GRAPH_SCOPES.meetingAiInsights,
    );
  }

  extractMeetingActions(
    meetingId: string,
    input: { transcriptId?: string; projectId?: string; profileSlug?: string; useAiInsights?: boolean },
  ): Promise<{ runId: string; profileSlug: string; meetingId: string; source: string }> {
    const scopes = input.useAiInsights ? GRAPH_SCOPES.meetingAiInsights : GRAPH_SCOPES.meetingTranscripts;
    return this.request(
      `/api/v1/m365/meetings/${encodeURIComponent(meetingId)}/extract-actions`,
      { method: "POST", body: JSON.stringify(input) },
      scopes,
    );
  }

  getMyPresence(): Promise<{ id: string; availability: string; activity: string; statusMessage: string | null }> {
    return this.request("/api/v1/m365/presence/me", {}, GRAPH_SCOPES.presence);
  }

  copilotRetrieval(input: {
    queryString: string;
    dataSource?: "sharePoint" | "oneDriveBusiness" | "externalItem";
    maximumNumberOfResults?: number;
  }): Promise<{ hits: Array<Record<string, unknown>> }> {
    return this.request(
      "/api/v1/m365/copilot/retrieval",
      { method: "POST", body: JSON.stringify(input) },
      GRAPH_SCOPES.copilotRetrieval,
    );
  }

  getAgentIdentityStatus(): Promise<{
    configured: boolean;
    mode: "fic" | "client_secret" | "unconfigured";
    blueprintId: string | null;
    agentIdentityId: string | null;
    provenance: "measured";
  }> {
    return this.request("/api/v1/m365/agent-identity/status");
  }

  getWorkIQCapabilities(probeLive = false): Promise<{
    enabled: boolean;
    connected: boolean;
    provenance: "measured" | "unavailable";
    endpoints: { mcp: string; rest: string; a2a: string };
    requiredScope: string;
    tools: Array<{ name: string; description?: string }>;
    agentCard: Record<string, unknown> | null;
  }> {
    return this.request("/api/v1/workiq/capabilities", {}, undefined, { requireWorkIQToken: probeLive });
  }

  askWorkIQ(question: string, context?: string): Promise<Record<string, unknown>> {
    return this.request(
      "/api/v1/workiq/ask",
      { method: "POST", body: JSON.stringify({ question, ...(context ? { context } : {}) }) },
      undefined,
      { requireWorkIQToken: true },
    );
  }

  retrieveWorkIQ(query: string, maxResults = 8): Promise<Record<string, unknown>> {
    return this.request(
      "/api/v1/workiq/retrieve",
      { method: "POST", body: JSON.stringify({ query, maxResults }) },
      undefined,
      { requireWorkIQToken: true },
    );
  }

  createWorkIQConversation(): Promise<{ id: string; status: string }> {
    return this.request("/api/v1/workiq/conversations", { method: "POST", body: "{}" }, undefined, {
      requireWorkIQToken: true,
    });
  }

  chatWorkIQ(conversationId: string, message: string): Promise<Record<string, unknown>> {
    return this.request(
      `/api/v1/workiq/conversations/${encodeURIComponent(conversationId)}/chat`,
      { method: "POST", body: JSON.stringify({ message }) },
      undefined,
      { requireWorkIQToken: true },
    );
  }

  delegateWorkIQA2A(prompt: string, agentName?: string): Promise<Record<string, unknown>> {
    return this.request(
      "/api/v1/workiq/a2a/delegate",
      { method: "POST", body: JSON.stringify({ prompt, ...(agentName ? { agentName } : {}) }) },
      undefined,
      { requireWorkIQToken: true },
    );
  }

  updatePlannerTaskDetails(
    taskId: string,
    input: {
      description?: string;
      checklist?: Array<{ id: string; title: string; isChecked?: boolean }>;
      references?: Array<{ url: string; alias: string; type?: string }>;
    },
  ): Promise<{ ok: boolean }> {
    return this.request(
      `/api/v1/m365/planner/tasks/${encodeURIComponent(taskId)}/details`,
      { method: "PATCH", body: JSON.stringify(input) },
      GRAPH_SCOPES.planner,
    );
  }

  listGraphSubscriptions(): Promise<{ subscriptions: Array<Record<string, unknown>> }> {
    return this.request("/api/v1/m365/subscriptions");
  }

  createGraphSubscription(input: {
    resource: string;
    changeType?: string;
    expirationMinutes?: number;
    projectId?: string;
  }): Promise<Record<string, unknown>> {
    return this.request(
      "/api/v1/m365/subscriptions",
      { method: "POST", body: JSON.stringify(input) },
      GRAPH_SCOPES.mailRead,
    );
  }

  renewGraphSubscription(subscriptionId: string, expirationMinutes = 60): Promise<Record<string, unknown>> {
    return this.request(
      `/api/v1/m365/subscriptions/${encodeURIComponent(subscriptionId)}/renew`,
      { method: "POST", body: JSON.stringify({ expirationMinutes }) },
      GRAPH_SCOPES.mailRead,
    );
  }

  deleteGraphSubscription(subscriptionId: string): Promise<void> {
    return this.request(
      `/api/v1/m365/subscriptions/${encodeURIComponent(subscriptionId)}`,
      { method: "DELETE" },
      GRAPH_SCOPES.mailRead,
    );
  }

  deltaSyncGraphSubscription(
    subscriptionId: string,
  ): Promise<{ count: number; items: Array<Record<string, unknown>> }> {
    return this.request(
      `/api/v1/m365/subscriptions/${encodeURIComponent(subscriptionId)}/delta-sync`,
      { method: "POST", body: "{}" },
      GRAPH_SCOPES.mailRead,
    );
  }

  listProjectSharePointLists(projectId: string): Promise<{ lists: Array<Record<string, unknown>> }> {
    return this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/sharepoint/lists`,
      {},
      GRAPH_SCOPES.sharePoint,
    );
  }

  listProjectSharePointItemVersions(
    projectId: string,
    itemId: string,
  ): Promise<{ versions: Array<Record<string, unknown>> }> {
    return this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/sharepoint/items/${encodeURIComponent(itemId)}/versions`,
      {},
      GRAPH_SCOPES.sharePoint,
    );
  }
}
