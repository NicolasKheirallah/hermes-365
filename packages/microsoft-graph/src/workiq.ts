import { wrapUntrustedExternalContent } from "@hermes365/auth";

export class WorkIQTokenUnavailableError extends Error {
  readonly statusCode = 401;
  constructor(
    message = "Work IQ delegated token unavailable or expired (requires scope api://workiq.svc.cloud.microsoft/WorkIQAgent.Ask with tenant admin consent).",
  ) {
    super(message);
    this.name = "WorkIQTokenUnavailableError";
  }
}

export class WorkIQApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly body?: string,
  ) {
    super(message);
    this.name = "WorkIQApiError";
  }
}

export const WORKIQ_DEFAULT_MCP_URL = "https://workiq.svc.cloud.microsoft/mcp";
export const WORKIQ_DEFAULT_REST_URL = "https://workiq.svc.cloud.microsoft/rest";
export const WORKIQ_DEFAULT_A2A_URL = "https://workiq.svc.cloud.microsoft/a2a";
export const WORKIQ_REQUIRED_SCOPE = "api://workiq.svc.cloud.microsoft/WorkIQAgent.Ask";

export type WorkIQMcpToolName =
  | "fetch"
  | "fetch_blob"
  | "create_entity"
  | "update_entity"
  | "delete_entity"
  | "do_action"
  | "call_function"
  | "ask"
  | "retrieve"
  | "list_agents"
  | "get_schema"
  | "search_paths";

export const WORKIQ_MUTATION_TOOLS: ReadonlySet<WorkIQMcpToolName> = new Set([
  "create_entity",
  "update_entity",
  "delete_entity",
  "do_action",
]);

export interface WorkIQClientOptions {
  accessToken: string;
  mcpUrl?: string;
  restUrl?: string;
  a2aUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface WorkIQMcpToolResult {
  tool: WorkIQMcpToolName;
  isError: boolean;
  rawContent: unknown;
  untrustedFramedText: string;
}

export interface WorkIQConversation {
  id: string;
  createdDateTime: string | null;
  status: string;
}

export interface WorkIQChatMessageInput {
  message: string;
  additionalContext?: Array<{ text: string; description?: string }>;
  locationHint?: { timeZone?: string; countryOrRegion?: string };
}

export interface WorkIQChatResult {
  conversationId: string;
  replyText: string;
  untrustedFramedReply: string;
  citations: Array<{ title: string; url: string; snippet?: string }>;
}

export interface WorkIQA2AAgentCard {
  name: string;
  description: string;
  url: string;
  version?: string;
  capabilities?: Record<string, unknown>;
  skills?: Array<{ id: string; name: string; description?: string }>;
}

export interface WorkIQA2ATaskResult {
  taskId: string;
  status: string;
  outputText: string;
  untrustedFramedOutput: string;
  raw: Record<string, unknown>;
}

/**
 * Microsoft Work IQ multi-protocol client (GA June 2026):
 * - MCP (`https://workiq.svc.cloud.microsoft/mcp`): 10+ generic tools ("fewer tools, more paths")
 * - REST (`https://workiq.svc.cloud.microsoft/rest/`): multi-turn Copilot conversations
 * - A2A (`https://workiq.svc.cloud.microsoft/a2a/`): agent-card discovery & multi-agent delegation
 *
 * Security invariants:
 * - Every retrieved/synthesized payload is framed with `wrapUntrustedExternalContent`
 *   to block indirect prompt injection.
 * - Mutation MCP tools (`create_entity`, `update_entity`, `delete_entity`, `do_action`)
 *   require explicit `confirmed: true` at the call boundary.
 */
export class WorkIQClient {
  private readonly accessToken: string;
  private readonly mcpUrl: string;
  private readonly restUrl: string;
  private readonly a2aUrl: string;
  private readonly fetchImpl: typeof fetch;
  private rpcCounter = 0;

  constructor(options: WorkIQClientOptions) {
    if (!options.accessToken.trim()) {
      throw new WorkIQTokenUnavailableError();
    }
    this.accessToken = options.accessToken.trim();
    this.mcpUrl = (options.mcpUrl ?? WORKIQ_DEFAULT_MCP_URL).replace(/\/+$/, "");
    this.restUrl = (options.restUrl ?? WORKIQ_DEFAULT_REST_URL).replace(/\/+$/, "");
    this.a2aUrl = (options.a2aUrl ?? WORKIQ_DEFAULT_A2A_URL).replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.accessToken}`);
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    if (!headers.has("Accept")) {
      headers.set("Accept", "application/json");
    }

    const res = await this.fetchImpl(url, {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(30_000),
    });

    if (res.status === 401) {
      throw new WorkIQTokenUnavailableError();
    }
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new WorkIQApiError(`Work IQ request failed (${res.status})`, res.status, errBody);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  // ── Work IQ MCP Protocol (JSON-RPC 2.0 over Streamable HTTP) ──────────────

  async listMcpTools(): Promise<Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>> {
    const payload = {
      jsonrpc: "2.0",
      id: ++this.rpcCounter,
      method: "tools/list",
      params: {},
    };
    const data = await this.requestJson<{
      result?: { tools?: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }> };
      error?: { code: number; message: string };
    }>(this.mcpUrl, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (data.error) {
      throw new WorkIQApiError(`Work IQ MCP tools/list error (${data.error.code}): ${data.error.message}`, 502);
    }
    return data.result?.tools ?? [];
  }

  async callMcpTool(
    tool: WorkIQMcpToolName,
    args: Record<string, unknown>,
    options: { confirmed?: boolean } = {},
  ): Promise<WorkIQMcpToolResult> {
    if (WORKIQ_MUTATION_TOOLS.has(tool) && !options.confirmed) {
      throw new WorkIQApiError(
        `Work IQ mutation tool '${tool}' requires explicit human confirmation (confirmed: true).`,
        428,
      );
    }

    const payload = {
      jsonrpc: "2.0",
      id: ++this.rpcCounter,
      method: "tools/call",
      params: { name: tool, arguments: args },
    };

    const data = await this.requestJson<{
      result?: { content?: Array<{ type?: string; text?: string; data?: unknown }>; isError?: boolean };
      error?: { code: number; message: string };
    }>(this.mcpUrl, {
      method: "POST",
      body: JSON.stringify(payload),
    });

    if (data.error) {
      throw new WorkIQApiError(`Work IQ MCP ${tool} failed (${data.error.code}): ${data.error.message}`, 502);
    }

    const content = data.result?.content ?? [];
    const textParts = content
      .map((item) => (typeof item.text === "string" ? item.text : JSON.stringify(item)))
      .join("\n");

    return {
      tool,
      isError: Boolean(data.result?.isError),
      rawContent: content,
      untrustedFramedText: wrapUntrustedExternalContent(`workiq:mcp:${tool}`, textParts || "(empty response)"),
    };
  }

  /** Natural-language workplace intelligence & organizational memory synthesis. */
  async ask(question: string, context?: string): Promise<WorkIQMcpToolResult> {
    return this.callMcpTool("ask", { query: question, ...(context ? { context } : {}) });
  }

  /** Retrieve-first grounding chunks for local Hermes synthesis (no remote LLM delegation). */
  async retrieve(
    query: string,
    options: { maxResults?: number; dataSources?: string[]; filter?: string } = {},
  ): Promise<WorkIQMcpToolResult> {
    return this.callMcpTool("retrieve", {
      query,
      ...(options.maxResults ? { maxResults: options.maxResults } : {}),
      ...(options.dataSources ? { dataSources: options.dataSources } : {}),
      ...(options.filter ? { filter: options.filter } : {}),
    });
  }

  /** Generic path read (e.g. `/me/messages`, `/me/events`, `/me/chats/{id}/messages`). */
  async fetchPath(path: string, queryParams?: Record<string, string>): Promise<WorkIQMcpToolResult> {
    return this.callMcpTool("fetch", { path, ...(queryParams ? { query: queryParams } : {}) });
  }

  /** Binary/large file retrieval via Work IQ MCP. */
  async fetchBlob(path: string): Promise<WorkIQMcpToolResult> {
    return this.callMcpTool("fetch_blob", { path });
  }

  /** Discover available M365 and Copilot Connector resource paths. */
  async searchPaths(query?: string): Promise<WorkIQMcpToolResult> {
    return this.callMcpTool("search_paths", query ? { query } : {});
  }

  /** Fetch runtime OpenAPI schema for a specific resource path. */
  async getSchema(path: string): Promise<WorkIQMcpToolResult> {
    return this.callMcpTool("get_schema", { path });
  }

  /** Discover available named / declarative tenant agents. */
  async listAgents(): Promise<WorkIQMcpToolResult> {
    return this.callMcpTool("list_agents", {});
  }

  // ── Work IQ REST Protocol (/rest/conversations) ───────────────────────────

  async createConversation(): Promise<WorkIQConversation> {
    const data = await this.requestJson<Record<string, unknown>>(`${this.restUrl}/conversations`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    return {
      id: String(data.id ?? ""),
      createdDateTime: typeof data.createdDateTime === "string" ? data.createdDateTime : null,
      status: String(data.status ?? "active"),
    };
  }

  async chat(conversationId: string, input: WorkIQChatMessageInput): Promise<WorkIQChatResult> {
    const data = await this.requestJson<Record<string, unknown>>(
      `${this.restUrl}/conversations/${encodeURIComponent(conversationId)}/chat`,
      {
        method: "POST",
        body: JSON.stringify({
          message: { text: input.message },
          ...(input.additionalContext ? { additionalContext: input.additionalContext } : {}),
          ...(input.locationHint ? { locationHint: input.locationHint } : {}),
        }),
      },
    );

    const messages = Array.isArray(data.messages) ? (data.messages as Array<Record<string, unknown>>) : [];
    const last = messages[messages.length - 1];
    const replyText =
      (typeof last?.text === "string" ? last.text : null) ??
      (typeof data.text === "string" ? data.text : null) ??
      (typeof data.response === "string" ? data.response : "");

    const rawCitations = Array.isArray(last?.attributions)
      ? (last.attributions as Array<Record<string, unknown>>)
      : Array.isArray(data.citations)
        ? (data.citations as Array<Record<string, unknown>>)
        : [];
    const citations = rawCitations
      .map((c) => ({
        title: String(c.providerDisplayName ?? c.title ?? "Source"),
        url: String(c.seeMoreWebUrl ?? c.url ?? ""),
        ...(typeof c.snippet === "string" ? { snippet: c.snippet } : {}),
      }))
      .filter((c) => Boolean(c.url || c.title));

    return {
      conversationId,
      replyText,
      untrustedFramedReply: wrapUntrustedExternalContent(
        `workiq:rest:conversation:${conversationId}`,
        replyText || "(empty reply)",
      ),
      citations,
    };
  }

  // ── Work IQ A2A Protocol (/a2a/) ──────────────────────────────────────────

  async discoverAgentCard(): Promise<WorkIQA2AAgentCard> {
    const data = await this.requestJson<Record<string, unknown>>(`${this.a2aUrl}/.well-known/agent-card.json`);
    return {
      name: String(data.name ?? "Work IQ"),
      description: String(data.description ?? ""),
      url: String(data.url ?? this.a2aUrl),
      ...(typeof data.version === "string" ? { version: data.version } : {}),
      ...(typeof data.capabilities === "object" && data.capabilities !== null
        ? { capabilities: data.capabilities as Record<string, unknown> }
        : {}),
      ...(Array.isArray(data.skills)
        ? {
            skills: (data.skills as Array<Record<string, unknown>>).map((s) => ({
              id: String(s.id ?? ""),
              name: String(s.name ?? ""),
              ...(typeof s.description === "string" ? { description: s.description } : {}),
            })),
          }
        : {}),
    };
  }

  async delegateA2ATask(params: {
    taskId: string;
    prompt: string;
    agentName?: string;
    metadata?: Record<string, unknown>;
  }): Promise<WorkIQA2ATaskResult> {
    const payload = {
      jsonrpc: "2.0",
      id: ++this.rpcCounter,
      method: "tasks/send",
      params: {
        id: params.taskId,
        message: {
          role: "user",
          parts: [{ type: "text", text: params.prompt }],
        },
        metadata: {
          ...(params.agentName ? { targetAgent: params.agentName } : {}),
          ...(params.metadata ?? {}),
        },
      },
    };

    const data = await this.requestJson<{
      result?: Record<string, unknown>;
      error?: { code: number; message: string };
    }>(`${this.a2aUrl}/`, {
      method: "POST",
      body: JSON.stringify(payload),
    });

    if (data.error) {
      throw new WorkIQApiError(`Work IQ A2A task failed (${data.error.code}): ${data.error.message}`, 502);
    }

    const result = data.result ?? {};
    const statusObj = (result.status as Record<string, unknown> | undefined) ?? {};
    const statusState = String(statusObj.state ?? result.state ?? "completed");
    const artifacts = Array.isArray(result.artifacts) ? (result.artifacts as Array<Record<string, unknown>>) : [];
    const outputParts: string[] = [];
    for (const art of artifacts) {
      const parts = Array.isArray(art.parts) ? (art.parts as Array<Record<string, unknown>>) : [];
      for (const p of parts) {
        if (typeof p.text === "string") outputParts.push(p.text);
      }
    }
    const statusMsg = statusObj.message as Record<string, unknown> | undefined;
    if (outputParts.length === 0 && statusMsg && Array.isArray(statusMsg.parts)) {
      for (const p of statusMsg.parts as Array<Record<string, unknown>>) {
        if (typeof p.text === "string") outputParts.push(p.text);
      }
    }
    const outputText = outputParts.join("\n").trim();

    return {
      taskId: String(result.id ?? params.taskId),
      status: statusState,
      outputText,
      untrustedFramedOutput: wrapUntrustedExternalContent(
        `workiq:a2a:${params.taskId}`,
        outputText || "(empty A2A output)",
      ),
      raw: result,
    };
  }
}
