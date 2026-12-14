import type {
  CreateRunInput,
  HermesCapabilities,
  RunEvent,
  RunStatus,
} from "@hermes365/contracts";

export class HermesOfflineError extends Error {
  constructor(message: string, public override readonly cause?: unknown) {
    super(message);
    this.name = "HermesOfflineError";
  }
}

export class HermesApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly body?: string
  ) {
    super(message);
    this.name = "HermesApiError";
  }
}

export interface HermesGatewayClientOptions {
  baseUrl: string;
  apiServerKey: string;
  timeoutMs?: number;
  allowNonLoopback?: boolean;
  fetchImpl?: typeof fetch;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export class HermesGatewayClient {
  private readonly baseUrl: string;
  private readonly apiServerKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HermesGatewayClientOptions) {
    const parsed = new URL(options.baseUrl);
    if (!options.allowNonLoopback && !LOOPBACK_HOSTS.has(parsed.hostname)) {
      throw new Error(
        `Refusing non-loopback Hermes gateway URL (${parsed.hostname}). Hermes must remain local-only.`
      );
    }
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiServerKey = options.apiServerKey;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private profilePath(profileSlug: string, routePath: string): string {
    const encoded = encodeURIComponent(profileSlug);
    return `${this.baseUrl}/p/${encoded}${routePath}`;
  }

  private async requestJson<T>(
    url: string,
    init: RequestInit = {},
    maxRetries = 2
  ): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const headers = new Headers(init.headers);
        headers.set("Authorization", `Bearer ${this.apiServerKey}`);
        if (init.body && !headers.has("Content-Type")) {
          headers.set("Content-Type", "application/json");
        }

        const res = await this.fetchImpl(url, {
          ...init,
          headers,
          signal: init.signal ?? controller.signal,
        });

        if (!res.ok) {
          const errBody = await res.text().catch(() => "");
          const retryable = res.status === 502 || res.status === 503 || res.status === 504;
          if (retryable && attempt < maxRetries) {
            await new Promise((r) => setTimeout(r, 150 * 2 ** attempt));
            continue;
          }
          throw new HermesApiError(
            `Hermes API ${init.method ?? "GET"} ${url} failed with HTTP ${res.status}`,
            res.status,
            errBody
          );
        }
        return (await res.json()) as T;
      } catch (err) {
        if (err instanceof HermesApiError) throw err;
        lastError = err;
        if (attempt < maxRetries && !init.signal?.aborted) {
          await new Promise((r) => setTimeout(r, 150 * 2 ** attempt));
          continue;
        }
      } finally {
        clearTimeout(timer);
      }
    }
    throw new HermesOfflineError(
      `Hermes gateway unreachable at ${this.baseUrl}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
      lastError
    );
  }

  /**
   * Reconciles previously active runs after Mac sleep/wake or service restart.
   */
  async reconcileActiveRuns(
    runs: Array<{ profileSlug: string; runId: string }>
  ): Promise<Array<{ runId: string; status: RunStatus | null; reachable: boolean }>> {
    const results: Array<{ runId: string; status: RunStatus | null; reachable: boolean }> = [];
    for (const item of runs) {
      try {
        const status = await this.getRun(item.profileSlug, item.runId);
        results.push({ runId: item.runId, status, reachable: true });
      } catch {
        results.push({ runId: item.runId, status: null, reachable: false });
      }
    }
    return results;
  }

  async probeCapabilities(): Promise<HermesCapabilities> {
    const probedAt = new Date().toISOString();
    try {
      const health = await this.requestJson<Record<string, unknown>>(
        `${this.baseUrl}/health/detailed`
      );
      let caps: Record<string, unknown> = {};
      try {
        caps = await this.requestJson<Record<string, unknown>>(
          `${this.baseUrl}/v1/capabilities`
        );
      } catch {
        caps = {};
      }

      const version =
        typeof health.version === "string"
          ? health.version
          : typeof caps.version === "string"
            ? caps.version
            : null;

      return {
        hermesVersion: version,
        gatewayReachable: true,
        runsApi: Boolean(caps.runs ?? true),
        profileMultiplexing: Boolean(caps.profile_multiplexing ?? true),
        roomGrants: Boolean(caps.room_grants ?? true),
        kanbanCli: true,
        projectsCli: true,
        jobsApi: Boolean(caps.jobs ?? true),
        teammatesPlugin: Boolean(caps.teammates_plugin ?? false),
        probedAt,
      };
    } catch {
      return {
        hermesVersion: null,
        gatewayReachable: false,
        runsApi: false,
        profileMultiplexing: false,
        roomGrants: false,
        kanbanCli: false,
        projectsCli: false,
        jobsApi: false,
        teammatesPlugin: false,
        probedAt,
      };
    }
  }

  async createRun(input: CreateRunInput): Promise<RunStatus> {
    const headers: Record<string, string> = {};
    if (input.sessionKey) headers["X-Hermes-Session-Key"] = input.sessionKey;
    if (input.idempotencyKey) headers["Idempotency-Key"] = input.idempotencyKey;

    const raw = await this.requestJson<Record<string, unknown>>(
      this.profilePath(input.profileSlug, "/v1/runs"),
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          prompt: input.prompt,
          input: input.prompt,
          ...(input.sessionKey ? { session_id: input.sessionKey, session_key: input.sessionKey } : {}),
          metadata: {
            project_id: input.projectId ?? null,
            correlation_id: input.correlationId ?? null,
            source: "hermes365",
          },
        }),
      }
    );

    return {
      runId: String(raw.run_id ?? raw.id ?? ""),
      profileSlug: input.profileSlug,
      status: normalizeRunStatus(raw.status),
      sessionId: raw.session_id ? String(raw.session_id) : null,
      outputText: typeof raw.output === "string" ? raw.output : null,
      error: typeof raw.error === "string" ? raw.error : null,
      startedAt: typeof raw.started_at === "string" ? raw.started_at : new Date().toISOString(),
      completedAt: typeof raw.completed_at === "string" ? raw.completed_at : null,
    };
  }

  async getRun(profileSlug: string, runId: string): Promise<RunStatus> {
    const raw = await this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, `/v1/runs/${encodeURIComponent(runId)}`)
    );
    return {
      runId: String(raw.run_id ?? raw.id ?? runId),
      profileSlug,
      status: normalizeRunStatus(raw.status),
      sessionId: raw.session_id ? String(raw.session_id) : null,
      outputText:
        typeof raw.output === "string"
          ? raw.output
          : typeof raw.output_text === "string"
            ? raw.output_text
            : null,
      error: typeof raw.error === "string" ? raw.error : null,
      startedAt: typeof raw.started_at === "string" ? raw.started_at : null,
      completedAt: typeof raw.completed_at === "string" ? raw.completed_at : null,
    };
  }

  async *streamRunEvents(
    profileSlug: string,
    runId: string,
    signal?: AbortSignal
  ): AsyncGenerator<RunEvent, void, void> {
    const url = this.profilePath(profileSlug, `/v1/runs/${encodeURIComponent(runId)}/events`);
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.apiServerKey}`,
          Accept: "text/event-stream",
        },
        signal,
      });
    } catch (err) {
      throw new HermesOfflineError(`Failed to open SSE stream for run ${runId}`, err);
    }

    if (!res.ok || !res.body) {
      const errBody = await res.text().catch(() => "");
      throw new HermesApiError(`SSE stream failed with HTTP ${res.status}`, res.status, errBody);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const parsed = parseSseFrame(frame, runId);
          if (parsed) yield parsed;
        }
      }
      if (buffer.trim()) {
        const parsed = parseSseFrame(buffer, runId);
        if (parsed) yield parsed;
      }
    } finally {
      reader.releaseLock();
    }
  }

  async submitApproval(
    profileSlug: string,
    runId: string,
    decision: { approvalId: string; approved: boolean; reason?: string }
  ): Promise<void> {
    await this.requestJson(
      this.profilePath(profileSlug, `/v1/runs/${encodeURIComponent(runId)}/approval`),
      {
        method: "POST",
        body: JSON.stringify({
          approval_id: decision.approvalId,
          approved: decision.approved,
          decision: decision.approved ? "approve" : "deny",
          reason: decision.reason ?? "",
        }),
      }
    );
  }

  async submitClarification(
    profileSlug: string,
    runId: string,
    answer: string
  ): Promise<void> {
    await this.requestJson(
      this.profilePath(profileSlug, `/v1/runs/${encodeURIComponent(runId)}/clarify`),
      {
        method: "POST",
        body: JSON.stringify({ answer }),
      }
    );
  }

  async steerRun(profileSlug: string, runId: string, message: string): Promise<void> {
    await this.requestJson(
      this.profilePath(profileSlug, `/v1/runs/${encodeURIComponent(runId)}/steer`),
      {
        method: "POST",
        body: JSON.stringify({ message }),
      }
    );
  }

  async stopRun(profileSlug: string, runId: string): Promise<void> {
    await this.requestJson(
      this.profilePath(profileSlug, `/v1/runs/${encodeURIComponent(runId)}/stop`),
      {
        method: "POST",
        body: JSON.stringify({}),
      }
    );
  }

  async listJobs(profileSlug: string): Promise<Array<Record<string, unknown>>> {
    const raw = await this.requestJson<Record<string, unknown> | Array<Record<string, unknown>>>(
      this.profilePath(profileSlug, "/api/jobs")
    );
    if (Array.isArray(raw)) return raw;
    return Array.isArray(raw.jobs) ? (raw.jobs as Array<Record<string, unknown>>) : [];
  }

  async controlJob(
    profileSlug: string,
    jobId: string,
    action: "pause" | "resume" | "run"
  ): Promise<void> {
    await this.requestJson(
      this.profilePath(profileSlug, `/api/jobs/${encodeURIComponent(jobId)}/${action}`),
      { method: "POST", body: JSON.stringify({}) }
    );
  }

  async listSessions(profileSlug: string): Promise<Array<Record<string, unknown>>> {
    const raw = await this.requestJson<Record<string, unknown> | Array<Record<string, unknown>>>(
      this.profilePath(profileSlug, "/api/sessions")
    );
    if (Array.isArray(raw)) return raw;
    if (Array.isArray(raw.data)) return raw.data as Array<Record<string, unknown>>;
    return Array.isArray(raw.sessions) ? (raw.sessions as Array<Record<string, unknown>>) : [];
  }

  async createSession(
    profileSlug: string,
    payload: { title?: string; model?: string } = {}
  ): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, "/api/sessions"),
      { method: "POST", body: JSON.stringify(payload) }
    );
  }

  async getSession(profileSlug: string, sessionId: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, `/api/sessions/${encodeURIComponent(sessionId)}`)
    );
  }

  async updateSession(
    profileSlug: string,
    sessionId: string,
    patch: { title?: string }
  ): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, `/api/sessions/${encodeURIComponent(sessionId)}`),
      { method: "PATCH", body: JSON.stringify(patch) }
    );
  }

  async deleteSession(profileSlug: string, sessionId: string): Promise<void> {
    await this.requestJson(
      this.profilePath(profileSlug, `/api/sessions/${encodeURIComponent(sessionId)}`),
      { method: "DELETE" }
    );
  }

  async createJob(
    profileSlug: string,
    payload: { name: string; schedule: string; prompt: string }
  ): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, "/api/jobs"),
      { method: "POST", body: JSON.stringify(payload) }
    );
  }

  async getJob(profileSlug: string, jobId: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, `/api/jobs/${encodeURIComponent(jobId)}`)
    );
  }

  async updateJob(
    profileSlug: string,
    jobId: string,
    patch: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, `/api/jobs/${encodeURIComponent(jobId)}`),
      { method: "PATCH", body: JSON.stringify(patch) }
    );
  }

  async deleteJob(profileSlug: string, jobId: string): Promise<void> {
    await this.requestJson(
      this.profilePath(profileSlug, `/api/jobs/${encodeURIComponent(jobId)}`),
      { method: "DELETE" }
    );
  }

  async listSkills(profileSlug: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, "/v1/skills")
    );
  }

  async listToolsets(profileSlug: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, "/v1/toolsets")
    );
  }

  async listProfileModels(profileSlug: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, "/v1/models")
    );
  }

  async resolveUnknownRun(profileSlug: string, runId: string, resolution: string): Promise<void> {
    await this.requestJson(
      this.profilePath(profileSlug, `/v1/runs/${encodeURIComponent(runId)}/resolve-unknown`),
      { method: "POST", body: JSON.stringify({ resolution }) }
    );
  }

  async inviteRoomMember(
    profileSlug: string,
    payload: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, "/v1/room-members/invitations"),
      { method: "POST", body: JSON.stringify(payload) }
    );
  }

  async getSessionMessages(
    profileSlug: string,
    sessionId: string
  ): Promise<Array<Record<string, unknown>>> {
    const raw = await this.requestJson<Record<string, unknown> | Array<Record<string, unknown>>>(
      this.profilePath(profileSlug, `/api/sessions/${encodeURIComponent(sessionId)}/messages`)
    );
    const list = Array.isArray(raw)
      ? raw
      : Array.isArray(raw.data)
        ? (raw.data as Array<Record<string, unknown>>)
        : Array.isArray(raw.messages)
          ? (raw.messages as Array<Record<string, unknown>>)
          : [];
    return list.map((m) => ({
      ...m,
      timestamp:
        typeof m.timestamp === "number"
          ? new Date(m.timestamp * 1000).toISOString()
          : m.timestamp,
    }));
  }

  async forkSession(profileSlug: string, sessionId: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, `/api/sessions/${encodeURIComponent(sessionId)}/fork`),
      { method: "POST", body: JSON.stringify({}) }
    );
  }

  async lockSessionModel(
    profileSlug: string,
    sessionId: string,
    model: string
  ): Promise<void> {
    await this.requestJson(
      this.profilePath(profileSlug, `/api/sessions/${encodeURIComponent(sessionId)}/model`),
      { method: "POST", body: JSON.stringify({ model }) }
    );
  }

  async getRoomCapabilities(profileSlug: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, "/v1/room-members/capabilities")
    );
  }

  async getModelOptions(profileSlug?: string): Promise<{
    providers: Array<{
      slug: string;
      name: string;
      is_current?: boolean;
      authenticated: boolean;
      models: string[];
    }>;
  }> {
    const url = profileSlug
      ? this.profilePath(profileSlug, "/api/model/options")
      : `${this.baseUrl}/api/model/options`;
    const raw = await this.requestJson<Record<string, unknown>>(url);
    const providers = Array.isArray(raw.providers)
      ? (raw.providers as Array<Record<string, unknown>>)
          .filter((p) => Boolean(p.authenticated || p.is_current || p.is_user_defined))
          .map((p) => ({
            slug: String(p.slug ?? ""),
            name: String(p.name ?? p.slug ?? ""),
            is_current: Boolean(p.is_current),
            authenticated: Boolean(p.authenticated),
            models: Array.isArray(p.models) ? p.models.map(String) : [],
          }))
      : [];
    return { providers };
  }
}

function normalizeRunStatus(raw: unknown): RunStatus["status"] {
  const s = String(raw ?? "running").toLowerCase();
  switch (s) {
    case "queued":
    case "pending":
      return "queued";
    case "awaiting_approval":
    case "approval_required":
      return "awaiting_approval";
    case "awaiting_clarification":
      return "awaiting_clarification";
    case "completed":
    case "succeeded":
    case "done":
      return "completed";
    case "failed":
    case "error":
      return "failed";
    case "cancelled":
    case "stopped":
      return "cancelled";
    default:
      return "running";
  }
}

function parseSseFrame(frame: string, runId: string): RunEvent | null {
  let eventName = "";
  const dataLines: string[] = [];

  for (const line of frame.split(/\r?\n/)) {
    if (line.startsWith("event:")) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trim());
    }
  }

  if (dataLines.length === 0) return null;
  const rawData = dataLines.join("\n");
  if (rawData === "[DONE]") return null;

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawData) as Record<string, unknown>;
  } catch {
    return {
      type: "delta",
      runId,
      text: rawData,
      timestamp: new Date().toISOString(),
    };
  }

  const timestamp =
    typeof payload.timestamp === "string"
      ? payload.timestamp
      : typeof payload.timestamp === "number"
        ? new Date(payload.timestamp * 1000).toISOString()
        : new Date().toISOString();
  const kind = String(payload.event ?? payload.type ?? eventName ?? "delta").toLowerCase();

  switch (kind) {
    case "delta":
    case "text_delta":
    case "message_delta":
    case "message.delta":
      return {
        type: "delta",
        runId,
        text: String(payload.text ?? payload.delta ?? ""),
        timestamp,
      };
    case "tool_call":
    case "tool.started":
    case "tool_started":
      return {
        type: "tool_call",
        runId,
        toolName: String(payload.tool ?? payload.tool_name ?? payload.toolName ?? "unknown"),
        summary:
          typeof payload.preview === "string" && payload.preview
            ? payload.preview
            : typeof payload.summary === "string"
              ? payload.summary
              : undefined,
        timestamp,
      };
    case "tool_result":
    case "tool.completed":
    case "tool_completed":
      return {
        type: "tool_result",
        runId,
        toolName: String(payload.tool ?? payload.tool_name ?? payload.toolName ?? "unknown"),
        ok: payload.error !== undefined ? !Boolean(payload.error) : Boolean(payload.ok ?? true),
        summary:
          typeof payload.preview === "string" && payload.preview
            ? payload.preview
            : typeof payload.summary === "string"
              ? payload.summary
              : undefined,
        timestamp,
      };
    case "approval_required":
    case "approval.required":
      return {
        type: "approval_required",
        runId,
        approvalId: String(payload.approval_id ?? payload.approvalId ?? ""),
        actionType: String(payload.action_type ?? payload.actionType ?? "tool_execution"),
        summary: String(payload.summary ?? "Approval required"),
        resourceTarget: String(payload.resource_target ?? payload.resourceTarget ?? "local"),
        riskLevel:
          payload.risk_level === "critical" ||
          payload.risk_level === "high" ||
          payload.risk_level === "medium" ||
          payload.risk_level === "low"
            ? payload.risk_level
            : "high",
        timestamp,
      };
    case "clarify_required":
    case "clarify.required":
    case "clarification.required":
      return {
        type: "clarify_required",
        runId,
        question: String(payload.question ?? payload.prompt ?? ""),
        timestamp,
      };
    case "completed":
    case "done":
    case "run.completed":
    case "run_completed":
      return {
        type: "completed",
        runId,
        outputText: String(payload.output_text ?? payload.output ?? ""),
        timestamp,
      };
    case "failed":
    case "error":
    case "run.failed":
    case "run_failed":
      return {
        type: "failed",
        runId,
        error: String(payload.error ?? payload.message ?? "Run failed"),
        timestamp,
      };
    case "cancelled":
    case "stopped":
    case "run.cancelled":
    case "run.stopped":
      return {
        type: "cancelled",
        runId,
        timestamp,
      };
    case "heartbeat":
    case "run.started":
      return {
        type: "heartbeat",
        runId,
        timestamp,
      };
    default:
      return null;
  }
}
