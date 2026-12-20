import { randomUUID } from "node:crypto";
import type { Express, Response } from "express";
import {
  WORKIQ_DEFAULT_A2A_URL,
  WORKIQ_DEFAULT_MCP_URL,
  WORKIQ_DEFAULT_REST_URL,
  WORKIQ_MUTATION_TOOLS,
  WorkIQClient,
  type WorkIQMcpToolName,
} from "@hermes365/microsoft-graph";
import {
  WorkIQA2ADelegateBodySchema,
  WorkIQAskBodySchema,
  WorkIQChatBodySchema,
  WorkIQMcpToolBodySchema,
  WorkIQRetrieveBodySchema,
} from "@hermes365/contracts";
import { handleError, type ApiContext, type AuthenticatedRequest } from "./context.js";

/**
 * Microsoft Work IQ routes (MCP, REST conversations, A2A delegation).
 *
 * All routes enforce Entra auth + fail-closed Work IQ delegated token binding
 * (api://workiq.svc.cloud.microsoft/WorkIQAgent.Ask) and untrusted-data framing.
 * Mutation MCP tools require owner role + explicit `confirmed: true`.
 */
export function registerWorkIQRoutes(app: Express, ctx: ApiContext): void {
  const {
    deps,
    auditMutation,
    getWorkIQToken,
    auth: { requireEntraAuth, requireCollaborator, requireOwner },
  } = ctx;

  const makeClient = (token: string) =>
    new WorkIQClient({
      accessToken: token,
      mcpUrl: deps.config.workiqMcpUrl ?? WORKIQ_DEFAULT_MCP_URL,
      restUrl: deps.config.workiqRestUrl ?? WORKIQ_DEFAULT_REST_URL,
      a2aUrl: deps.config.workiqA2aUrl ?? WORKIQ_DEFAULT_A2A_URL,
    });

  // Honest capability & policy probe (works even without a Work IQ token for static status)
  app.get("/api/v1/workiq/capabilities", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const base = {
      enabled: Boolean(deps.config.workiqEnabled),
      endpoints: {
        mcp: deps.config.workiqMcpUrl ?? WORKIQ_DEFAULT_MCP_URL,
        rest: deps.config.workiqRestUrl ?? WORKIQ_DEFAULT_REST_URL,
        a2a: deps.config.workiqA2aUrl ?? WORKIQ_DEFAULT_A2A_URL,
      },
      requiredScope: "api://workiq.svc.cloud.microsoft/WorkIQAgent.Ask",
    };

    const rawToken = req.headers["x-workiq-token"];
    if (typeof rawToken !== "string" || !rawToken.trim()) {
      res.json({
        ...base,
        connected: false,
        provenance: "unavailable",
        tools: [],
        agents: null,
        agentCard: null,
      });
      return;
    }

    const token = await getWorkIQToken(req, res);
    if (!token) return;
    const client = makeClient(token);
    const [toolsRes, pathsRes, agentsRes, cardRes] = await Promise.allSettled([
      client.listMcpTools(),
      client.searchPaths(),
      client.listAgents(),
      client.discoverAgentCard(),
    ]);

    res.json({
      ...base,
      connected: toolsRes.status === "fulfilled" || cardRes.status === "fulfilled",
      provenance: "measured",
      tools: toolsRes.status === "fulfilled" ? toolsRes.value : [],
      paths: pathsRes.status === "fulfilled" ? pathsRes.value.rawContent : null,
      agents: agentsRes.status === "fulfilled" ? agentsRes.value.rawContent : null,
      agentCard: cardRes.status === "fulfilled" ? cardRes.value : null,
    });
  });

  // Natural-language workplace intelligence (`ask` MCP tool)
  app.post("/api/v1/workiq/ask", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const token = await getWorkIQToken(req, res);
    if (!token) return;
    const parsed = WorkIQAskBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid Work IQ ask payload", details: parsed.error.flatten() });
      return;
    }
    try {
      const client = makeClient(token);
      const result = await client.ask(parsed.data.question, parsed.data.context);
      res.json(result);
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  // Retrieve-first grounding chunks for local Hermes RAG (`retrieve` MCP tool)
  app.post("/api/v1/workiq/retrieve", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const token = await getWorkIQToken(req, res);
    if (!token) return;
    const parsed = WorkIQRetrieveBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid Work IQ retrieve payload", details: parsed.error.flatten() });
      return;
    }
    try {
      const client = makeClient(token);
      const result = await client.retrieve(parsed.data.query, {
        maxResults: parsed.data.maxResults,
        dataSources: parsed.data.dataSources,
        filter: parsed.data.filter,
      });
      res.json(result);
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  // Work IQ REST multi-turn conversations
  app.post("/api/v1/workiq/conversations", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const token = await getWorkIQToken(req, res);
    if (!token) return;
    try {
      const client = makeClient(token);
      const conversation = await client.createConversation();
      res.status(201).json(conversation);
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.post(
    "/api/v1/workiq/conversations/:conversationId/chat",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const token = await getWorkIQToken(req, res);
      if (!token) return;
      const parsed = WorkIQChatBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid Work IQ chat payload", details: parsed.error.flatten() });
        return;
      }
      try {
        const client = makeClient(token);
        const reply = await client.chat(String(req.params.conversationId), parsed.data);
        res.json(reply);
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // Generic policy-gated Work IQ MCP tool invocation
  app.post("/api/v1/workiq/mcp/tool", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = WorkIQMcpToolBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid Work IQ MCP tool payload", details: parsed.error.flatten() });
      return;
    }
    const tool = parsed.data.tool as WorkIQMcpToolName;
    if (WORKIQ_MUTATION_TOOLS.has(tool)) {
      // Fail-closed: mutation tools require owner role + explicit confirmation.
      if (req.principal?.role !== "owner") {
        res.status(403).json({ error: `Owner role required to execute Work IQ mutation tool '${tool}'.` });
        return;
      }
      if (!parsed.data.confirmed) {
        res.status(428).json({
          error: `Explicit confirmation is required before executing Work IQ mutation tool '${tool}'.`,
          code: "CONFIRMATION_REQUIRED",
        });
        return;
      }
    }
    const token = await getWorkIQToken(req, res);
    if (!token) return;
    try {
      const client = makeClient(token);
      const result = await client.callMcpTool(tool, parsed.data.arguments, { confirmed: parsed.data.confirmed });
      if (WORKIQ_MUTATION_TOOLS.has(tool)) {
        auditMutation(req, `workiq.mcp.${tool}`, String(parsed.data.arguments.path ?? tool));
      }
      res.json(result);
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  // Work IQ A2A delegation
  app.post(
    "/api/v1/workiq/a2a/delegate",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const token = await getWorkIQToken(req, res);
      if (!token) return;
      const parsed = WorkIQA2ADelegateBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid Work IQ A2A delegation payload", details: parsed.error.flatten() });
        return;
      }
      try {
        const client = makeClient(token);
        const taskId = `h365-a2a-${randomUUID().slice(0, 12)}`;
        const result = await client.delegateA2ATask({
          taskId,
          prompt: parsed.data.prompt,
          agentName: parsed.data.agentName,
          metadata: parsed.data.metadata,
        });
        auditMutation(req, "workiq.a2a.delegate", parsed.data.agentName ?? taskId);
        res.json(result);
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  // Runtime OpenAPI schema introspection for a specific Work IQ path (owner/collaborator/viewer read)
  app.get("/api/v1/workiq/schema", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const pathParam = String(req.query.path ?? "").trim();
    if (!pathParam) {
      res.status(400).json({ error: "Query parameter 'path' is required." });
      return;
    }
    const token = await getWorkIQToken(req, res);
    if (!token) return;
    try {
      const client = makeClient(token);
      const result = await client.getSchema(pathParam);
      res.json(result);
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  // Keep requireOwner referenced if future admin toggles are added
  void requireOwner;
}
