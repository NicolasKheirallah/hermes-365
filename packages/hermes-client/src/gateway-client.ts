import { execFile } from "node:child_process";
import type { CreateRunInput, HermesCapabilities, RunEvent, RunStatus, RunUsage } from "@hermes365/contracts";

/** Extracts token usage from heterogeneous Hermes payloads (nested or flat, snake/camel). */
export function extractUsage(payload: Record<string, unknown>): RunUsage | undefined {
  const src = (payload.usage ?? payload) as Record<string, unknown>;
  const num = (...keys: string[]): number | undefined => {
    for (const k of keys) {
      const v = src[k];
      if (typeof v === "number" && Number.isFinite(v) && v >= 0) return Math.trunc(v);
    }
    return undefined;
  };
  const usage: RunUsage = {};
  const input = num("input_tokens", "inputTokens", "prompt_tokens", "promptTokens");
  const output = num("output_tokens", "outputTokens", "completion_tokens", "completionTokens");
  const total = num("total_tokens", "totalTokens");
  const cacheRead = num("cache_read_tokens", "cacheReadTokens", "cache_read_input_tokens");
  const cacheWrite = num("cache_write_tokens", "cacheWriteTokens", "cache_creation_input_tokens");
  const reasoning = num("reasoning_tokens", "reasoningTokens");
  if (input !== undefined) usage.inputTokens = input;
  if (output !== undefined) usage.outputTokens = output;
  if (total !== undefined) usage.totalTokens = total;
  else if (input !== undefined && output !== undefined) usage.totalTokens = input + output;
  if (cacheRead !== undefined) usage.cacheReadTokens = cacheRead;
  if (cacheWrite !== undefined) usage.cacheWriteTokens = cacheWrite;
  if (reasoning !== undefined) usage.reasoningTokens = reasoning;
  // Model attribution for ledger cost estimation (forward-looking: payloads
  // without a model string simply leave it unset, never guessed).
  const modelRaw = [src.model, src.model_name, src.modelId, src.model_id, payload.model, payload.model_name].find(
    (v): v is string => typeof v === "string" && v.trim().length > 0,
  );
  if (modelRaw) usage.model = modelRaw.trim().slice(0, 128);
  return Object.keys(usage).length > 0 ? usage : undefined;
}

export class HermesOfflineError extends Error {
  constructor(
    message: string,
    public override readonly cause?: unknown,
  ) {
    super(message);
    this.name = "HermesOfflineError";
  }
}

export class HermesApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly body?: string,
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
  /** Override Hermes CLI presence probe (mainly for tests). */
  cliProbe?: () => Promise<boolean>;
  /** Profile slug used to empirically probe /p/{slug}/ multiplexing (optional). */
  defaultProfileSlug?: string;
  /** Called once per run completion that carries token usage (all stream paths). */
  onRunUsage?: (profileSlug: string, usage: RunUsage, runId: string) => void;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/**
 * Validates + encodes one URL path segment (audit SEC-2). encodeURIComponent
 * alone leaves "." untouched, so a ".." segment is collapsed by WHATWG URL
 * parsing and escapes the /p/{profile}/ prefix. Reject dot-segments and any
 * separator/escape characters outright; legitimate ids never contain them.
 */
function pathSegment(value: string, label: string): string {
  const hasControlChar = [...value].some((ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127;
  });
  if (!value || value === "." || value === ".." || /[/?#\\%]/.test(value) || hasControlChar) {
    // HermesApiError(400) so route-layer handleError surfaces a client
    // error, not a 500, for caller-supplied identifiers (audit SEC-2).
    throw new HermesApiError(`Invalid ${label} for Hermes gateway path`, 400);
  }
  return encodeURIComponent(value);
}

export class HermesGatewayClient {
  private readonly baseUrl: string;
  private readonly apiServerKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly cliProbe: () => Promise<boolean>;
  private readonly defaultProfileSlug?: string;
  private readonly onRunUsage?: (profileSlug: string, usage: RunUsage, runId: string) => void;
  private cliProbeCache: { at: number; available: boolean } | null = null;
  private probeCache: { at: number; value: HermesCapabilities } | null = null;
  private probeInFlight: Promise<HermesCapabilities> | null = null;

  constructor(options: HermesGatewayClientOptions) {
    const parsed = new URL(options.baseUrl);
    if (!options.allowNonLoopback && !LOOPBACK_HOSTS.has(parsed.hostname)) {
      throw new Error(`Refusing non-loopback Hermes gateway URL (${parsed.hostname}). Hermes must remain local-only.`);
    }
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiServerKey = options.apiServerKey;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.defaultProfileSlug = options.defaultProfileSlug;
    this.onRunUsage = options.onRunUsage;
    this.cliProbe =
      options.cliProbe ??
      (() =>
        new Promise<boolean>((resolve) => {
          execFile("hermes", ["--version"], { timeout: 5_000 }, (err) => resolve(!err));
        }));
  }

  private async probeHermesCli(): Promise<boolean> {
    const now = Date.now();
    if (this.cliProbeCache && now - this.cliProbeCache.at < 60_000) {
      return this.cliProbeCache.available;
    }
    const available = await this.cliProbe().catch(() => false);
    this.cliProbeCache = { at: now, available };
    return available;
  }

  private profilePath(profileSlug: string, routePath: string): string {
    return `${this.baseUrl}/p/${pathSegment(profileSlug, "profile slug")}${routePath}`;
  }

  private async requestJson<T>(url: string, init: RequestInit = {}, maxRetries = 2): Promise<T> {
    // Only retry idempotent requests: safe methods, or POSTs carrying an
    // Idempotency-Key the gateway can dedupe. Retrying a bare POST whose
    // response was lost could duplicate side effects (approvals, jobs).
    const method = (init.method ?? "GET").toUpperCase();
    const hasIdempotencyKey = new Headers(init.headers).has("Idempotency-Key");
    const attempts = ["GET", "HEAD", "OPTIONS"].includes(method) || hasIdempotencyKey ? maxRetries : 0;
    let lastError: unknown;
    for (let attempt = 0; attempt <= attempts; attempt++) {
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
          // Merge caller + timeout signals (audit ARCH-9): `??` discarded
          // the timeout controller whenever a caller signal existed.
          signal: init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal,
        });

        if (!res.ok) {
          const errBody = await res.text().catch(() => "");
          const retryable = res.status === 502 || res.status === 503 || res.status === 504;
          if (retryable && attempt < attempts) {
            await new Promise((r) => setTimeout(r, 150 * 2 ** attempt));
            continue;
          }
          throw new HermesApiError(
            `Hermes API ${init.method ?? "GET"} ${url} failed with HTTP ${res.status}`,
            res.status,
            errBody,
          );
        }
        return (await res.json()) as T;
      } catch (err) {
        if (err instanceof HermesApiError) throw err;
        lastError = err;
        if (attempt < attempts && !init.signal?.aborted) {
          await new Promise((r) => setTimeout(r, 150 * 2 ** attempt));
        }
      } finally {
        clearTimeout(timer);
      }
    }
    throw new HermesOfflineError(
      `Hermes gateway unreachable at ${this.baseUrl}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
      lastError,
    );
  }

  /**
   * Reconciles previously active runs after Mac sleep/wake or service restart.
   * Fetches are bounded-concurrent (default 4); results preserve input order
   * and per-run error mapping exactly as the former sequential loop.
   */
  async reconcileActiveRuns(
    runs: Array<{ profileSlug: string; runId: string }>,
    opts?: { maxConcurrent?: number },
  ): Promise<Array<{ runId: string; status: RunStatus | null; reachable: boolean; errorStatus?: number }>> {
    type Result = { runId: string; status: RunStatus | null; reachable: boolean; errorStatus?: number };
    const results = new Array<Result>(runs.length);
    let next = 0;
    const workerCount = Math.min(Math.max(1, opts?.maxConcurrent ?? 4), runs.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (next < runs.length) {
        const index = next++;
        const item = runs[index];
        if (!item) break;
        try {
          const status = await this.getRun(item.profileSlug, item.runId);
          results[index] = { runId: item.runId, status, reachable: true };
        } catch (err) {
          results[index] = {
            runId: item.runId,
            status: null,
            reachable: false,
            errorStatus: err instanceof HermesApiError ? err.statusCode : undefined,
          };
        }
      }
    });
    await Promise.all(workers);
    return results;
  }

  /** Cached (5s) + de-duplicated capability probe; safe on health paths. */
  async probeCapabilities(): Promise<HermesCapabilities> {
    const now = Date.now();
    if (this.probeCache && now - this.probeCache.at < 5_000) return this.probeCache.value;
    if (this.probeInFlight) return this.probeInFlight;
    this.probeInFlight = this.probeCapabilitiesImpl()
      .then((value) => {
        this.probeCache = { at: Date.now(), value };
        return value;
      })
      .finally(() => {
        this.probeInFlight = null;
      });
    return this.probeInFlight;
  }

  private async probeCapabilitiesImpl(): Promise<HermesCapabilities> {
    const probedAt = new Date().toISOString();
    try {
      // Fresh timeout signal per call (audit ARCH-9): one shared signal made
      // retries of slower probes reuse an already-aborted signal.
      const probeSignal = () => AbortSignal.timeout(3_000);
      const [health, caps, profileReachable, cliAvailable] = await Promise.all([
        this.requestJson<Record<string, unknown>>(`${this.baseUrl}/health/detailed`, { signal: probeSignal() }),
        this.requestJson<Record<string, unknown>>(`${this.baseUrl}/v1/capabilities`, { signal: probeSignal() }).catch(
          () => ({}) as Record<string, unknown>,
        ),
        (async () => {
          if (!this.defaultProfileSlug) return false;
          try {
            await this.requestJson(this.profilePath(this.defaultProfileSlug, "/v1/capabilities"), {
              signal: probeSignal(),
            });
            return true;
          } catch {
            return false;
          }
        })(),
        this.probeHermesCli(),
      ]);

      const version =
        typeof health.version === "string" ? health.version : typeof caps.version === "string" ? caps.version : null;

      // Real Hermes shape: { features: {...}, endpoints: {...} }.
      // Flat keys are still accepted for older/mock gateways.
      const features = (caps.features ?? {}) as Record<string, unknown>;
      const endpoints = (caps.endpoints ?? {}) as Record<string, unknown>;
      const hasEndpoint = (key: string) => endpoints[key] !== undefined;

      // Empirical multiplexing probe: only claim it when /p/<slug>/ answers.
      const profileMultiplexing = Boolean(caps.profile_multiplexing ?? profileReachable ?? false);

      return {
        hermesVersion: version,
        gatewayReachable: true,
        // Unknown means unavailable: never fabricate capability from absence.
        runsApi: Boolean(caps.runs ?? features.run_submission ?? hasEndpoint("runs")),
        profileMultiplexing,
        roomGrants: Boolean(caps.room_grants ?? features.room_grants ?? hasEndpoint("room_members") ?? false),
        kanbanCli: cliAvailable,
        projectsCli: cliAvailable,
        jobsApi: Boolean(caps.jobs ?? features.jobs_admin ?? hasEndpoint("jobs") ?? false),
        teammatesPlugin: Boolean(
          caps.teammates_plugin ?? features.teammates_plugin ?? hasEndpoint("teammates") ?? false,
        ),
        runUnknownResolution: Boolean(
          caps.run_unknown_resolution ??
            features.run_unknown_resolution ??
            hasEndpoint("run_unknown_resolution") ??
            false,
        ),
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
        runUnknownResolution: false,
        probedAt,
      };
    }
  }

  async createRun(input: CreateRunInput): Promise<RunStatus> {
    const headers: Record<string, string> = {};
    if (input.sessionKey) headers["X-Hermes-Session-Key"] = input.sessionKey;
    if (input.idempotencyKey) headers["Idempotency-Key"] = input.idempotencyKey;

    const raw = await this.requestJson<Record<string, unknown>>(this.profilePath(input.profileSlug, "/v1/runs"), {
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
    });

    const runId = String(raw.run_id ?? raw.id ?? "");
    if (!runId) {
      throw new HermesApiError(`Hermes createRun for profile ${input.profileSlug} returned no run_id`, 502);
    }
    return {
      runId,
      profileSlug: input.profileSlug,
      status: normalizeRunStatus(raw.status),
      ...extractAdmissionIdentity(raw),
      sessionId: raw.session_id ? String(raw.session_id) : null,
      outputText: typeof raw.output === "string" ? raw.output : null,
      error: typeof raw.error === "string" ? raw.error : null,
      startedAt: typeof raw.started_at === "string" ? raw.started_at : new Date().toISOString(),
      completedAt: typeof raw.completed_at === "string" ? raw.completed_at : null,
      usage: extractUsage(raw),
    };
  }

  async getRun(profileSlug: string, runId: string): Promise<RunStatus> {
    const raw = await this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, `/v1/runs/${pathSegment(runId, "run id")}`),
    );
    const status = normalizeRunStatus(raw.status);
    const usage = extractUsage(raw);
    if (status === "completed" && usage) {
      try {
        this.onRunUsage?.(profileSlug, usage, runId);
      } catch {
        // Usage accounting must never break status polling.
      }
    }
    return {
      runId: String(raw.run_id ?? raw.id ?? runId),
      profileSlug,
      status: normalizeRunStatus(raw.status),
      ...extractAdmissionIdentity(raw),
      sessionId: raw.session_id ? String(raw.session_id) : null,
      outputText:
        typeof raw.output === "string" ? raw.output : typeof raw.output_text === "string" ? raw.output_text : null,
      error: typeof raw.error === "string" ? raw.error : null,
      startedAt: typeof raw.started_at === "string" ? raw.started_at : null,
      completedAt: typeof raw.completed_at === "string" ? raw.completed_at : null,
      usage: extractUsage(raw),
    };
  }

  async *streamRunEvents(
    profileSlug: string,
    runId: string,
    signal?: AbortSignal,
  ): AsyncGenerator<RunEvent, void, void> {
    const url = this.profilePath(profileSlug, `/v1/runs/${pathSegment(runId, "run id")}/events`);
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
          if (parsed) {
            if (parsed.type === "completed" && parsed.usage) {
              try {
                this.onRunUsage?.(profileSlug, parsed.usage, runId);
              } catch {
                // Usage accounting must never break streaming.
              }
            }
            yield parsed;
          }
        }
      }
      if (buffer.trim()) {
        const parsed = parseSseFrame(buffer, runId);
        if (parsed) {
          if (parsed.type === "completed" && parsed.usage) {
            try {
              this.onRunUsage?.(profileSlug, parsed.usage, runId);
            } catch {
              // Usage accounting must never break streaming.
            }
          }
          yield parsed;
        }
      }
    } finally {
      // Cancel the body stream so a consumer-throw exit doesn't leave the
      // socket dangling until the caller's abort timeout fires.
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }

  async submitApproval(
    profileSlug: string,
    runId: string,
    decision: { approvalId: string; approved: boolean; reason?: string },
  ): Promise<void> {
    await this.requestJson(this.profilePath(profileSlug, `/v1/runs/${pathSegment(runId, "run id")}/approval`), {
      method: "POST",
      headers: {
        "Idempotency-Key": `h365-approval-${decision.approvalId}-${decision.approved ? "approved" : "denied"}`,
      },
      body: JSON.stringify({
        approval_id: decision.approvalId,
        approved: decision.approved,
        decision: decision.approved ? "approve" : "deny",
        reason: decision.reason ?? "",
      }),
    });
  }

  async submitClarification(profileSlug: string, runId: string, answer: string): Promise<void> {
    await this.requestJson(this.profilePath(profileSlug, `/v1/runs/${pathSegment(runId, "run id")}/clarify`), {
      method: "POST",
      body: JSON.stringify({ answer }),
    });
  }

  async steerRun(profileSlug: string, runId: string, message: string): Promise<void> {
    await this.requestJson(this.profilePath(profileSlug, `/v1/runs/${pathSegment(runId, "run id")}/steer`), {
      method: "POST",
      body: JSON.stringify({ message }),
    });
  }

  async stopRun(profileSlug: string, runId: string): Promise<void> {
    await this.requestJson(this.profilePath(profileSlug, `/v1/runs/${pathSegment(runId, "run id")}/stop`), {
      method: "POST",
      body: JSON.stringify({}),
    });
  }

  async listJobs(profileSlug: string): Promise<Array<Record<string, unknown>>> {
    const raw = await this.requestJson<Record<string, unknown> | Array<Record<string, unknown>>>(
      this.profilePath(profileSlug, "/api/jobs"),
    );
    if (Array.isArray(raw)) return raw;
    return Array.isArray(raw.jobs) ? (raw.jobs as Array<Record<string, unknown>>) : [];
  }

  async controlJob(profileSlug: string, jobId: string, action: "pause" | "resume" | "run"): Promise<void> {
    await this.requestJson(this.profilePath(profileSlug, `/api/jobs/${pathSegment(jobId, "job id")}/${action}`), {
      method: "POST",
      body: JSON.stringify({}),
    });
  }

  async listSessions(profileSlug: string): Promise<Array<Record<string, unknown>>> {
    const raw = await this.requestJson<Record<string, unknown> | Array<Record<string, unknown>>>(
      this.profilePath(profileSlug, "/api/sessions"),
    );
    if (Array.isArray(raw)) return raw;
    if (Array.isArray(raw.data)) return raw.data as Array<Record<string, unknown>>;
    return Array.isArray(raw.sessions) ? (raw.sessions as Array<Record<string, unknown>>) : [];
  }

  async createSession(
    profileSlug: string,
    payload: { title?: string; model?: string } = {},
  ): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(this.profilePath(profileSlug, "/api/sessions"), {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async getSession(profileSlug: string, sessionId: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, `/api/sessions/${pathSegment(sessionId, "session id")}`),
    );
  }

  async updateSession(
    profileSlug: string,
    sessionId: string,
    patch: { title?: string },
  ): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, `/api/sessions/${pathSegment(sessionId, "session id")}`),
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  }

  async deleteSession(profileSlug: string, sessionId: string): Promise<void> {
    await this.requestJson(this.profilePath(profileSlug, `/api/sessions/${pathSegment(sessionId, "session id")}`), {
      method: "DELETE",
    });
  }

  async createJob(
    profileSlug: string,
    payload: { name: string; schedule: string; prompt: string },
  ): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(this.profilePath(profileSlug, "/api/jobs"), {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  /** Single-job read (wired via GET /api/v1/jobs/:jobId for edit prefill). */
  async getJob(profileSlug: string, jobId: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, `/api/jobs/${pathSegment(jobId, "job id")}`),
    );
  }

  /** Single-job PATCH (wired via PATCH /api/v1/jobs/:jobId). */
  async updateJob(
    profileSlug: string,
    jobId: string,
    patch: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, `/api/jobs/${pathSegment(jobId, "job id")}`),
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  }

  async deleteJob(profileSlug: string, jobId: string): Promise<void> {
    await this.requestJson(this.profilePath(profileSlug, `/api/jobs/${pathSegment(jobId, "job id")}`), {
      method: "DELETE",
    });
  }

  async listSkills(profileSlug: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(this.profilePath(profileSlug, "/v1/skills"));
  }

  async listToolsets(profileSlug: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(this.profilePath(profileSlug, "/v1/toolsets"));
  }

  async listProfileModels(profileSlug: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(this.profilePath(profileSlug, "/v1/models"));
  }

  /**
   * Acknowledges a canonical-authority "unknown" run: the gateway owner
   * restarted mid-turn and lost the outcome, pausing later turns in the
   * session until this is resolved. The body must contain exactly
   * {admission_id, execution_generation} (read from the run payload); the
   * gateway replays the same terminal receipt to an exact retry, so a lost
   * response is safe to repeat. Returns the terminal receipt.
   */
  async resolveUnknownRun(
    profileSlug: string,
    runId: string,
    admissionId: string,
    executionGeneration: number,
  ): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, `/v1/runs/${pathSegment(runId, "run id")}/resolve-unknown`),
      {
        method: "POST",
        body: JSON.stringify({ admission_id: admissionId, execution_generation: executionGeneration }),
      },
    );
  }

  /**
   * Reserved adapter surface: Hermes room-grants invitations
   * (POST /v1/room-members/invitations). No current caller while
   * capabilities.roomGrants is false on the live gateway, so discussions run
   * as bounded sequential /v1/runs instead. Kept deliberately so room-grant
   * support can be wired without new adapter code when the endpoint exists.
   */
  async inviteRoomMember(profileSlug: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(this.profilePath(profileSlug, "/v1/room-members/invitations"), {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async getSessionMessages(profileSlug: string, sessionId: string): Promise<Array<Record<string, unknown>>> {
    const raw = await this.requestJson<Record<string, unknown> | Array<Record<string, unknown>>>(
      this.profilePath(profileSlug, `/api/sessions/${pathSegment(sessionId, "session id")}/messages`),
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
      timestamp: typeof m.timestamp === "number" ? new Date(m.timestamp * 1000).toISOString() : m.timestamp,
    }));
  }

  async forkSession(profileSlug: string, sessionId: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, `/api/sessions/${pathSegment(sessionId, "session id")}/fork`),
      { method: "POST", body: JSON.stringify({}) },
    );
  }

  async lockSessionModel(profileSlug: string, sessionId: string, model: string): Promise<void> {
    await this.requestJson(
      this.profilePath(profileSlug, `/api/sessions/${pathSegment(sessionId, "session id")}/model`),
      {
        method: "POST",
        body: JSON.stringify({ model }),
      },
    );
  }

  /** Reserved adapter surface: room-members capabilities probe (see inviteRoomMember). No current caller while roomGrants is false. */
  async getRoomCapabilities(profileSlug: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(this.profilePath(profileSlug, "/v1/room-members/capabilities"));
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
    const url = profileSlug ? this.profilePath(profileSlug, "/api/model/options") : `${this.baseUrl}/api/model/options`;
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
    case "waiting_for_approval":
      return "awaiting_approval";
    case "awaiting_clarification":
    case "waiting_for_clarification":
      return "awaiting_clarification";
    // Canonical-authority "unknown": execution outcome lost in an owner
    // restart. Non-terminal by design. It must stay distinct from "running"
    // so pollers resolve it instead of waiting forever.
    case "unknown":
      return "unknown";
    case "completed":
    case "succeeded":
    case "done":
      return "completed";
    case "failed":
    case "error":
      return "failed";
    case "cancelled":
    case "stopped":
    case "interrupted":
      return "cancelled";
    default:
      return "running";
  }
}

/** admission_id/execution_generation identity carried by canonical-authority run payloads. */
function extractAdmissionIdentity(payload: Record<string, unknown>): {
  admissionId?: string;
  executionGeneration?: number;
} {
  const admissionId =
    typeof payload.admission_id === "string" && payload.admission_id.length > 0 ? payload.admission_id : undefined;
  const generation =
    typeof payload.execution_generation === "number" &&
    Number.isInteger(payload.execution_generation) &&
    payload.execution_generation >= 0
      ? payload.execution_generation
      : undefined;
  return {
    ...(admissionId !== undefined ? { admissionId } : {}),
    ...(generation !== undefined ? { executionGeneration: generation } : {}),
  };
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
    case "message.interim": {
      // Mid-turn commentary. When already_streamed, the same text already
      // went out as message.delta. Drop it to avoid double-appending in
      // accumulators; otherwise surface it as delta so nothing is lost.
      if (payload.already_streamed === true) return null;
      const text = String(payload.text ?? "");
      return text ? { type: "delta", runId, text, timestamp } : null;
    }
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
        ok: payload.error !== undefined ? !payload.error : Boolean(payload.ok ?? true),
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
        usage: extractUsage(payload),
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
    case "tool.failed":
      return {
        type: "tool_result",
        runId,
        toolName: String(payload.tool ?? payload.tool_name ?? payload.toolName ?? "unknown"),
        ok: false,
        summary:
          typeof payload.preview === "string" && payload.preview
            ? payload.preview
            : typeof payload.summary === "string"
              ? payload.summary
              : typeof payload.error === "string"
                ? payload.error
                : undefined,
        timestamp,
      };
    case "subagent.start":
      // Delegation lifecycle boundaries ride the existing tool-progress
      // vocabulary so every consumer (Teams dispatch drops them, web
      // inspector renders them) observes delegation instead of silence.
      return {
        type: "tool_call",
        runId,
        toolName: "subagent",
        summary:
          typeof payload.goal === "string" && payload.goal
            ? payload.goal
            : typeof payload.preview === "string" && payload.preview
              ? payload.preview
              : undefined,
        timestamp,
      };
    case "subagent.complete": {
      const statusText = typeof payload.status === "string" ? payload.status.toLowerCase() : "";
      return {
        type: "tool_result",
        runId,
        toolName: "subagent",
        ok: !["failed", "error", "timeout", "timed_out", "cancelled", "interrupted"].includes(statusText),
        summary:
          typeof payload.summary === "string" && payload.summary
            ? payload.summary
            : typeof payload.output_tail === "string" && payload.output_tail
              ? payload.output_tail
              : statusText || undefined,
        timestamp,
      };
    }
    case "cancelled":
    case "stopped":
    case "run.cancelled":
    case "run.stopped":
    case "run.interrupted":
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
