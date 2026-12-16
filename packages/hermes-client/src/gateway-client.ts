import { execFile } from "node:child_process";
import type {
  ApprovalChoice,
  CreateRunInput,
  HermesCapabilities,
  ModelOptions,
  PendingRunControl,
  RunEvent,
  RunStatus,
  RunUsage,
} from "@hermes365/contracts";

/** Maps contract model options to the gateway wire shape (api_server_request_options.py). */
function toModelOptionsWire(opts: ModelOptions | undefined): Record<string, unknown> | undefined {
  if (!opts) return undefined;
  const wire: Record<string, unknown> = {};
  if (opts.reasoningEnabled !== undefined || opts.reasoningEffort !== undefined) {
    wire.reasoning = {
      enabled: opts.reasoningEnabled ?? opts.reasoningEffort !== "none",
      ...(opts.reasoningEffort ? { effort: opts.reasoningEffort } : {}),
    };
  }
  if (opts.reasoningEffort) wire.reasoning_effort = opts.reasoningEffort;
  // Gateway takes the service_tier branch when present and ignores `fast`;
  // sending both would be silently contradictory, so serviceTier wins.
  if (opts.serviceTier) wire.service_tier = opts.serviceTier;
  else if (opts.fast !== undefined) wire.fast = opts.fast;
  return Object.keys(wire).length > 0 ? wire : undefined;
}

function parseVersionParts(version: string | null): number[] {
  if (!version) return [];
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(version);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [];
}

function versionAtLeast(version: string | null, major: number, minor: number, patch: number): boolean {
  const parts = parseVersionParts(version);
  if (parts.length === 0) return false;
  const [a = 0, b = 0, c = 0] = parts;
  if (a !== major) return a > major;
  if (b !== minor) return b > minor;
  return c >= patch;
}

function extractFrameSeq(frame: string): number | undefined {
  let idSeq: number | undefined;
  const dataLines: string[] = [];
  for (const line of frame.split(/\r?\n/)) {
    if (line.startsWith("id:")) {
      const n = Number(line.slice(3).trim());
      if (Number.isInteger(n) && n >= 0) idSeq = n;
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trim());
    }
  }
  if (idSeq !== undefined) return idSeq;
  try {
    const payload = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
    const seq = payload.seq;
    return typeof seq === "number" && Number.isInteger(seq) && seq >= 0 ? seq : undefined;
  } catch {
    return undefined;
  }
}

function parsePendingControls(raw: Record<string, unknown>): PendingRunControl[] {
  const out: PendingRunControl[] = [];
  const push = (item: Record<string, unknown>, kindHint?: string) => {
    const promptId = String(item.prompt_id ?? item.request_id ?? "");
    if (!promptId) return;
    const gen = item.execution_generation;
    out.push({
      kind: String(item.kind ?? kindHint ?? "unknown"),
      promptId,
      ...(typeof gen === "number" && Number.isInteger(gen) && gen >= 0 ? { executionGeneration: gen } : {}),
      ...(typeof item.question === "string" ? { question: item.question } : {}),
      ...(typeof item.command === "string" ? { command: item.command } : {}),
      ...(typeof item.description === "string" ? { description: item.description } : {}),
      choices: Array.isArray(item.choices) ? item.choices.map(String) : [],
    });
  };
  if (Array.isArray(raw.pending_controls)) {
    for (const item of raw.pending_controls as Array<Record<string, unknown>>) push(item);
  }
  // Legacy runs projection carries the pending approval event inline.
  const approval = raw.approval;
  if (approval && typeof approval === "object") {
    push(approval as Record<string, unknown>, "approval");
  }
  return out;
}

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

  private async requestJson<T>(
    url: string,
    init: RequestInit = {},
    maxRetries = 2,
    authOverride?: { scheme: string; token: string },
  ): Promise<T> {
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
        headers.set(
          "Authorization",
          authOverride ? `${authOverride.scheme} ${authOverride.token}` : `Bearer ${this.apiServerKey}`,
        );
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

      // The v0.23.1 /v1/capabilities payload never advertises jobs or
      // room-members (jobs_admin is hard-coded false and the endpoint table
      // omits both, api_server.py _STATIC_FEATURE_FLAGS/_CAPABILITY_ENDPOINTS)
      // even though _http_route_table registers them unconditionally. For a
      // version-matched gateway the route table is the truth; feature flags
      // remain authoritative for other/older gateways.
      const routeTableKnown = versionAtLeast(version, 0, 23, 1);
      const runsIdempotencyRaw = features.runs_idempotency;
      const runsIdempotency =
        runsIdempotencyRaw === true ||
        (typeof runsIdempotencyRaw === "object" &&
          runsIdempotencyRaw !== null &&
          (runsIdempotencyRaw as Record<string, unknown>).supported === true);

      return {
        hermesVersion: version,
        gatewayReachable: true,
        // Unknown means unavailable: never fabricate capability from absence.
        runsApi: Boolean(caps.runs ?? features.run_submission ?? hasEndpoint("runs")),
        profileMultiplexing,
        roomGrants: Boolean(caps.room_grants || features.room_grants || hasEndpoint("room_members") || routeTableKnown),
        kanbanCli: cliAvailable,
        projectsCli: cliAvailable,
        // `||` (not `??`): the 0.23.1 payload hard-codes jobs_admin=false,
        // which must not mask the verified route table.
        jobsApi: Boolean(caps.jobs || features.jobs_admin || hasEndpoint("jobs") || routeTableKnown),
        teammatesPlugin: Boolean(
          caps.teammates_plugin ?? features.teammates_plugin ?? hasEndpoint("teammates") ?? false,
        ),
        runUnknownResolution: Boolean(
          caps.run_unknown_resolution ??
            features.run_unknown_resolution ??
            hasEndpoint("run_unknown_resolution") ??
            false,
        ),
        runsIdempotency,
        reasoningStreaming: features.reasoning_streaming === true,
        sessionChat: Boolean(features.session_chat ?? hasEndpoint("session_chat")),
        corsEnabled: features.cors === true,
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
        runsIdempotency: false,
        reasoningStreaming: false,
        sessionChat: false,
        corsEnabled: false,
        probedAt,
      };
    }
  }

  async createRun(input: CreateRunInput): Promise<RunStatus> {
    const headers: Record<string, string> = {};
    if (input.sessionKey) headers["X-Hermes-Session-Key"] = input.sessionKey;
    if (input.idempotencyKey) headers["Idempotency-Key"] = input.idempotencyKey;

    // The gateway reads `input` only (api_server_runs.py _handle_runs): a
    // `prompt` field, body `session_key`, and `metadata` are silently
    // ignored upstream, so do not pretend they tag the gateway run —
    // project/correlation attribution stays in Hermes 365's own store.
    const modelOptionsWire = toModelOptionsWire(input.modelOptions);
    const raw = await this.requestJson<Record<string, unknown>>(this.profilePath(input.profileSlug, "/v1/runs"), {
      method: "POST",
      headers,
      body: JSON.stringify({
        input: input.prompt,
        ...(input.sessionKey ? { session_id: input.sessionKey } : {}),
        ...(input.model ? { model: input.model } : {}),
        ...(input.provider ? { provider: input.provider } : {}),
        ...(modelOptionsWire ? { model_options: modelOptionsWire } : {}),
        ...(input.instructions ? { instructions: input.instructions } : {}),
        ...(input.author
          ? {
              author: {
                ...(input.author.id ? { id: input.author.id } : {}),
                ...(input.author.name ? { name: input.author.name } : {}),
                ...(input.author.isBot !== undefined ? { is_bot: input.author.isBot } : {}),
              },
            }
          : {}),
        ...(input.conversationHistory?.length ? { conversation_history: input.conversationHistory } : {}),
        ...(input.previousResponseId ? { previous_response_id: input.previousResponseId } : {}),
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
      pendingControls: parsePendingControls(raw),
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
      pendingControls: parsePendingControls(raw),
    };
  }

  async *streamRunEvents(
    profileSlug: string,
    runId: string,
    signal?: AbortSignal,
    opts?: { lastSeq?: number },
  ): AsyncGenerator<RunEvent, void, void> {
    const url = this.profilePath(profileSlug, `/v1/runs/${pathSegment(runId, "run id")}/events`);
    let res: Response;
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.apiServerKey}`,
        Accept: "text/event-stream",
      };
      // Gateway resume: Last-Event-ID replays from the 1000-event backlog
      // (api_server_runs.py _handle_run_events). Without it a reconnect
      // replays from the start only while the backlog survives.
      if (opts?.lastSeq !== undefined && Number.isInteger(opts.lastSeq) && opts.lastSeq >= 0) {
        headers["Last-Event-ID"] = String(opts.lastSeq);
      }
      res = await this.fetchImpl(url, {
        method: "GET",
        headers,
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
          const rawParsed = parseSseFrame(frame, runId);
          const parsed =
            rawParsed && rawParsed.seq === undefined ? { ...rawParsed, seq: extractFrameSeq(frame) } : rawParsed;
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
        const rawParsed = parseSseFrame(buffer, runId);
        const parsed =
          rawParsed && rawParsed.seq === undefined ? { ...rawParsed, seq: extractFrameSeq(buffer) } : rawParsed;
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

  /**
   * Resolves the gateway prompt identity for an approval/clarify answer.
   * Canonical-authority gateways require exactly
   * {request_id, execution_generation, choice|answer}
   * (api_server_authority_runs.respond_run); legacy gateways read
   * {choice, request_id?} and ignore extras. Explicit caller values win,
   * then the run's pending_controls projection, then the caller's
   * approvalId as a best-effort request_id candidate (rows created from
   * approval.request carry the gateway request_id as their id).
   */
  private async resolveRunControlContext(
    profileSlug: string,
    runId: string,
    kind: "approval" | "clarify",
    explicit: { requestId?: string; executionGeneration?: number; weakRequestId?: string },
  ): Promise<{ requestId?: string; executionGeneration?: number }> {
    let requestId = explicit.requestId;
    let generation = explicit.executionGeneration;
    if (requestId !== undefined && generation !== undefined) return { requestId, executionGeneration: generation };
    try {
      const status = await this.getRun(profileSlug, runId);
      generation ??= status.executionGeneration;
      const candidates = status.pendingControls.filter((c) => c.kind === kind);
      const exact =
        explicit.weakRequestId !== undefined
          ? candidates.find((c) => c.promptId === explicit.weakRequestId)
          : undefined;
      // Exact weak-id match wins; a sole pending prompt is unambiguous even
      // when the weak candidate (a Hermes 365 row id) does not match it.
      const pending = exact ?? (candidates.length === 1 ? candidates[0] : undefined);
      if (pending) {
        // The live projection is authoritative over weak candidates (a
        // Hermes 365 row id is only sometimes the gateway request_id).
        if (explicit.requestId === undefined) requestId = pending.promptId;
        generation ??= pending.executionGeneration;
      } else if (explicit.requestId === undefined && candidates.length > 1) {
        // Answering the wrong pending prompt is worse than failing loud:
        // with no exact identity match, refuse to guess.
        throw new HermesApiError(
          `Ambiguous ${kind} resolution for run ${runId}: ${candidates.length} pending prompts and no exact request_id match`,
          409,
        );
      }
    } catch (err) {
      if (err instanceof HermesApiError && err.statusCode === 409) throw err;
      // Resolution is best-effort: legacy-shaped payloads remain possible
      // when the run is already terminal or the status read fails.
    }
    requestId ??= explicit.weakRequestId;
    return { requestId, ...(generation !== undefined ? { executionGeneration: generation } : {}) };
  }

  async submitApproval(
    profileSlug: string,
    runId: string,
    decision: {
      approvalId?: string;
      approved?: boolean;
      choice?: ApprovalChoice;
      requestId?: string;
      executionGeneration?: number;
      reason?: string;
    },
  ): Promise<void> {
    const choice: ApprovalChoice = decision.choice ?? (decision.approved === false ? "deny" : "once");
    if (!["once", "session", "always", "deny"].includes(choice)) {
      throw new HermesApiError(`Invalid approval choice "${choice}"`, 400);
    }
    if (decision.approved !== undefined && decision.choice !== undefined && decision.approved !== (choice !== "deny")) {
      throw new HermesApiError("approved flag disagrees with choice", 400);
    }
    const ctx = await this.resolveRunControlContext(profileSlug, runId, "approval", {
      requestId: decision.requestId,
      weakRequestId: decision.approvalId,
      executionGeneration: decision.executionGeneration,
    });
    const body =
      ctx.executionGeneration !== undefined && ctx.requestId
        ? { request_id: ctx.requestId, execution_generation: ctx.executionGeneration, choice }
        : { choice, ...(ctx.requestId ? { request_id: ctx.requestId } : {}) };
    await this.requestJson(this.profilePath(profileSlug, `/v1/runs/${pathSegment(runId, "run id")}/approval`), {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  async submitClarification(
    profileSlug: string,
    runId: string,
    answer: string,
    opts?: { requestId?: string; executionGeneration?: number },
  ): Promise<void> {
    const ctx = await this.resolveRunControlContext(profileSlug, runId, "clarify", {
      requestId: opts?.requestId,
      executionGeneration: opts?.executionGeneration,
    });
    const body =
      ctx.executionGeneration !== undefined && ctx.requestId
        ? { request_id: ctx.requestId, execution_generation: ctx.executionGeneration, answer }
        : { answer };
    await this.requestJson(this.profilePath(profileSlug, `/v1/runs/${pathSegment(runId, "run id")}/clarify`), {
      method: "POST",
      body: JSON.stringify(body),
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

  async listJobs(profileSlug: string, opts?: { includeDisabled?: boolean }): Promise<Array<Record<string, unknown>>> {
    const qs = opts?.includeDisabled ? "?include_disabled=true" : "";
    const raw = await this.requestJson<Record<string, unknown> | Array<Record<string, unknown>>>(
      this.profilePath(profileSlug, `/api/jobs${qs}`),
    );
    if (Array.isArray(raw)) return raw;
    return Array.isArray(raw.jobs) ? (raw.jobs as Array<Record<string, unknown>>) : [];
  }

  async controlJob(
    profileSlug: string,
    jobId: string,
    action: "pause" | "resume" | "run",
    opts?: { prompt?: string },
  ): Promise<void> {
    await this.requestJson(this.profilePath(profileSlug, `/api/jobs/${pathSegment(jobId, "job id")}/${action}`), {
      method: "POST",
      // POST /api/jobs/{id}/run accepts an optional transient {prompt}.
      body: JSON.stringify(action === "run" && opts?.prompt ? { prompt: opts.prompt } : {}),
    });
  }

  async listSessions(
    profileSlug: string,
    opts?: {
      limit?: number;
      offset?: number;
      source?: string;
      title?: string;
      includeChildren?: boolean;
      includeHidden?: boolean;
    },
  ): Promise<Array<Record<string, unknown>>> {
    return (await this.listSessionsPage(profileSlug, opts)).sessions;
  }

  async listSessionsPage(
    profileSlug: string,
    opts?: {
      limit?: number;
      offset?: number;
      source?: string;
      title?: string;
      includeChildren?: boolean;
      includeHidden?: boolean;
    },
  ): Promise<{ sessions: Array<Record<string, unknown>>; limit: number; offset: number; hasMore: boolean }> {
    const params = new URLSearchParams();
    if (opts?.limit !== undefined) params.set("limit", String(Math.trunc(opts.limit)));
    if (opts?.offset !== undefined) params.set("offset", String(Math.trunc(opts.offset)));
    if (opts?.source) params.set("source", opts.source);
    if (opts?.title) params.set("title", opts.title);
    if (opts?.includeChildren) params.set("include_children", "true");
    if (opts?.includeHidden) params.set("include_hidden", "true");
    const qs = params.toString();
    const raw = await this.requestJson<Record<string, unknown> | Array<Record<string, unknown>>>(
      this.profilePath(profileSlug, `/api/sessions${qs ? `?${qs}` : ""}`),
    );
    if (Array.isArray(raw)) return { sessions: raw, limit: raw.length, offset: opts?.offset ?? 0, hasMore: false };
    const sessions = (Array.isArray(raw.data) ? raw.data : Array.isArray(raw.sessions) ? raw.sessions : []) as Array<
      Record<string, unknown>
    >;
    return {
      sessions,
      limit: typeof raw.limit === "number" ? raw.limit : sessions.length,
      offset: typeof raw.offset === "number" ? raw.offset : (opts?.offset ?? 0),
      hasMore: raw.has_more === true,
    };
  }

  async createSession(
    profileSlug: string,
    payload: {
      title?: string;
      model?: string;
      id?: string;
      systemPrompt?: string;
      source?: string;
      provider?: string;
      modelOptions?: ModelOptions;
      requireModelLock?: boolean;
    } = {},
  ): Promise<Record<string, unknown>> {
    const modelOptionsWire = toModelOptionsWire(payload.modelOptions);
    return this.requestJson<Record<string, unknown>>(this.profilePath(profileSlug, "/api/sessions"), {
      method: "POST",
      body: JSON.stringify({
        ...(payload.id ? { id: payload.id } : {}),
        ...(payload.title ? { title: payload.title } : {}),
        ...(payload.model ? { model: payload.model } : {}),
        ...(payload.provider ? { provider: payload.provider } : {}),
        ...(payload.systemPrompt ? { system_prompt: payload.systemPrompt } : {}),
        ...(payload.source ? { source: payload.source } : {}),
        ...(modelOptionsWire ? { model_options: modelOptionsWire } : {}),
        ...(payload.requireModelLock ? { require_model_lock: true } : {}),
      }),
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
    patch: {
      title?: string;
      endReason?: string;
      pinned?: boolean;
      archived?: boolean;
      hidden?: boolean;
      unread?: boolean;
    },
  ): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, `/api/sessions/${pathSegment(sessionId, "session id")}`),
      {
        method: "PATCH",
        body: JSON.stringify({
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.endReason !== undefined ? { end_reason: patch.endReason } : {}),
          ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
          ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
          ...(patch.hidden !== undefined ? { hidden: patch.hidden } : {}),
          ...(patch.unread !== undefined ? { unread: patch.unread } : {}),
        }),
      },
    );
  }

  async deleteSession(profileSlug: string, sessionId: string): Promise<void> {
    await this.requestJson(this.profilePath(profileSlug, `/api/sessions/${pathSegment(sessionId, "session id")}`), {
      method: "DELETE",
    });
  }

  async createJob(
    profileSlug: string,
    payload: {
      name: string;
      schedule: string;
      prompt: string;
      deliver?: string;
      skills?: string[];
      repeat?: number;
      paused?: boolean;
      pausedReason?: string;
    },
  ): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(this.profilePath(profileSlug, "/api/jobs"), {
      method: "POST",
      body: JSON.stringify({
        name: payload.name,
        schedule: payload.schedule,
        prompt: payload.prompt,
        ...(payload.deliver ? { deliver: payload.deliver } : {}),
        ...(payload.skills?.length ? { skills: payload.skills } : {}),
        ...(payload.repeat !== undefined ? { repeat: payload.repeat } : {}),
        ...(payload.paused !== undefined ? { paused: payload.paused } : {}),
        ...(payload.pausedReason ? { paused_reason: payload.pausedReason } : {}),
      }),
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
   * Hermes hosted-room member invitations (POST /v1/room-members/invitations,
   * Bearer API key). Body must carry the full room authority identity
   * (api_server_room_grants.py:146-170). Still no production caller —
   * discussions run as bounded sequential /v1/runs — but the surface is now
   * wire-correct so hosted-room adoption does not need new adapter code.
   */
  async inviteRoomMember(
    profileSlug: string,
    payload: {
      roomId: string;
      homeInstallId: string;
      authorityGatewayId: string;
      authorityEpoch: number;
      memberId: string;
      grantId?: string;
      ttlSeconds?: number;
      statusTtlSeconds?: number;
    },
  ): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(this.profilePath(profileSlug, "/v1/room-members/invitations"), {
      method: "POST",
      body: JSON.stringify({
        room_id: payload.roomId,
        home_install_id: payload.homeInstallId,
        authority_gateway_id: payload.authorityGatewayId,
        authority_epoch: payload.authorityEpoch,
        member_id: payload.memberId,
        ...(payload.grantId ? { grant_id: payload.grantId } : {}),
        ...(payload.ttlSeconds !== undefined ? { ttl_seconds: payload.ttlSeconds } : {}),
        ...(payload.statusTtlSeconds !== undefined ? { status_ttl_seconds: payload.statusTtlSeconds } : {}),
      }),
    });
  }

  private roomGrantAuth(grantToken: string): { scheme: string; token: string } {
    if (!grantToken) throw new HermesApiError("HermesRoom grant token is required for this route", 400);
    return { scheme: "HermesRoom", token: grantToken };
  }

  /** POST /v1/room-members/grants/refresh — HermesRoom `dispatch` grant required. */
  async refreshRoomGrant(
    profileSlug: string,
    grantToken: string,
    opts?: { ttlSeconds?: number },
  ): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, "/v1/room-members/grants/refresh"),
      { method: "POST", body: JSON.stringify(opts?.ttlSeconds !== undefined ? { ttl_seconds: opts.ttlSeconds } : {}) },
      2,
      this.roomGrantAuth(grantToken),
    );
  }

  /** POST /v1/room-members/grants/revoke — HermesRoom `status` grant; body must be empty. */
  async revokeRoomGrant(profileSlug: string, grantToken: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, "/v1/room-members/grants/revoke"),
      { method: "POST", body: JSON.stringify({}) },
      2,
      this.roomGrantAuth(grantToken),
    );
  }

  /** POST /v1/room-members/runs/close — HermesRoom `stop` grant; closes idempotency key room:{task}:{gen}. */
  async closeRoomRun(
    profileSlug: string,
    grantToken: string,
    payload: { taskId: string; executionGeneration: number },
  ): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, "/v1/room-members/runs/close"),
      {
        method: "POST",
        body: JSON.stringify({ task_id: payload.taskId, execution_generation: payload.executionGeneration }),
      },
      2,
      this.roomGrantAuth(grantToken),
    );
  }

  async getSessionMessages(
    profileSlug: string,
    sessionId: string,
    opts?: { limit?: number; offset?: number; order?: "oldest" | "latest"; includeCompacted?: boolean },
  ): Promise<Array<Record<string, unknown>>> {
    const params = new URLSearchParams();
    if (opts?.limit !== undefined) params.set("limit", String(Math.trunc(opts.limit)));
    if (opts?.offset !== undefined) params.set("offset", String(Math.trunc(opts.offset)));
    if (opts?.order) params.set("order", opts.order);
    if (opts?.includeCompacted !== undefined) params.set("include_compacted", String(opts.includeCompacted));
    const qs = params.toString();
    const raw = await this.requestJson<Record<string, unknown> | Array<Record<string, unknown>>>(
      this.profilePath(
        profileSlug,
        `/api/sessions/${pathSegment(sessionId, "session id")}/messages${qs ? `?${qs}` : ""}`,
      ),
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

  async forkSession(
    profileSlug: string,
    sessionId: string,
    payload: { id?: string; title?: string } = {},
  ): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, `/api/sessions/${pathSegment(sessionId, "session id")}/fork`),
      {
        method: "POST",
        body: JSON.stringify({
          ...(payload.id ? { id: payload.id } : {}),
          ...(payload.title ? { title: payload.title } : {}),
        }),
      },
    );
  }

  async lockSessionModel(
    profileSlug: string,
    sessionId: string,
    model: string,
    opts?: { provider?: string; modelOptions?: ModelOptions },
  ): Promise<void> {
    const modelOptionsWire = toModelOptionsWire(opts?.modelOptions);
    await this.requestJson(
      this.profilePath(profileSlug, `/api/sessions/${pathSegment(sessionId, "session id")}/model`),
      {
        method: "POST",
        body: JSON.stringify({
          model,
          ...(opts?.provider ? { provider: opts.provider } : {}),
          ...(modelOptionsWire ? { model_options: modelOptionsWire } : {}),
        }),
      },
    );
  }

  /**
   * GET /v1/room-members/capabilities — requires a HermesRoom `status`
   * grant token (NOT the API-server Bearer key; the gateway rejects the
   * Bearer scheme here). Reserved until hosted rooms are adopted.
   */
  async getRoomCapabilities(profileSlug: string, grantToken: string): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      this.profilePath(profileSlug, "/v1/room-members/capabilities"),
      {},
      2,
      this.roomGrantAuth(grantToken),
    );
  }

  async getModelOptions(
    profileSlug?: string,
    opts?: { refresh?: boolean; includeUnconfigured?: boolean },
  ): Promise<{
    providers: Array<{
      slug: string;
      name: string;
      is_current?: boolean;
      authenticated: boolean;
      models: string[];
    }>;
  }> {
    const params = new URLSearchParams();
    if (opts?.refresh) params.set("refresh", "true");
    if (opts?.includeUnconfigured !== undefined) params.set("include_unconfigured", String(opts.includeUnconfigured));
    const qs = params.toString();
    const base = profileSlug
      ? this.profilePath(profileSlug, "/api/model/options")
      : `${this.baseUrl}/api/model/options`;
    const url = qs ? `${base}?${qs}` : base;
    const raw = await this.requestJson<Record<string, unknown>>(url);
    const providers = Array.isArray(raw.providers)
      ? (raw.providers as Array<Record<string, unknown>>)
          .filter(
            (p) => opts?.includeUnconfigured === true || Boolean(p.authenticated || p.is_current || p.is_user_defined),
          )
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
    // Live gateway wire name is approval.request (api_server._approval_request_event
    // / session_pending_controls.register): fields are request_id (legacy) or
    // prompt_id (authority), choices[], redacted command/description, and
    // execution_generation under authority. Legacy names kept for mocks/older gateways.
    case "approval.request":
    case "approval_required":
    case "approval.required": {
      const requestId = String(
        payload.request_id ?? payload.prompt_id ?? payload.approval_id ?? payload.approvalId ?? "",
      );
      const generation = payload.execution_generation;
      const description = typeof payload.description === "string" ? payload.description : undefined;
      const command = typeof payload.command === "string" ? payload.command : undefined;
      return {
        type: "approval_required",
        runId,
        approvalId: requestId,
        actionType: String(payload.action_type ?? payload.actionType ?? "tool_execution"),
        summary:
          (typeof payload.summary === "string" && payload.summary) || description || command || "Approval required",
        resourceTarget: String(payload.resource_target ?? payload.resourceTarget ?? "local"),
        riskLevel:
          payload.risk_level === "critical" ||
          payload.risk_level === "high" ||
          payload.risk_level === "medium" ||
          payload.risk_level === "low"
            ? payload.risk_level
            : payload.smart_denied === true
              ? "critical"
              : "high",
        timestamp,
        ...(requestId ? { requestId } : {}),
        ...(typeof generation === "number" && Number.isInteger(generation) && generation >= 0
          ? { executionGeneration: generation }
          : {}),
        ...(Array.isArray(payload.choices) ? { choices: payload.choices.map(String) } : {}),
        ...(command ? { command } : {}),
        ...(description ? { description } : {}),
      };
    }
    // Live gateway wire name is clarify.request (session_pending_controls.register_clarify).
    case "clarify.request":
    case "clarify_required":
    case "clarify.required":
    case "clarification.required": {
      const requestId = String(payload.prompt_id ?? payload.request_id ?? "");
      const generation = payload.execution_generation;
      return {
        type: "clarify_required",
        runId,
        question: String(payload.question ?? payload.prompt ?? ""),
        timestamp,
        ...(requestId ? { requestId } : {}),
        ...(typeof generation === "number" && Number.isInteger(generation) && generation >= 0
          ? { executionGeneration: generation }
          : {}),
        ...(Array.isArray(payload.choices) ? { choices: payload.choices.map(String) } : {}),
        ...(typeof payload.multi_select === "boolean" ? { multiSelect: payload.multi_select } : {}),
      };
    }
    case "reasoning.available": {
      const text = String(payload.text ?? payload.delta ?? "");
      return text ? { type: "reasoning", runId, text, timestamp } : null;
    }
    case "replay.truncated": {
      const oldest = payload.oldest_retained_seq;
      const requested = payload.requested_seq;
      return {
        type: "replay_truncated",
        runId,
        timestamp,
        ...(typeof oldest === "number" && Number.isInteger(oldest) && oldest >= 0 ? { oldestRetainedSeq: oldest } : {}),
        ...(typeof requested === "number" && Number.isInteger(requested) && requested >= 0
          ? { requestedSeq: requested }
          : {}),
      };
    }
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
