import { z } from "zod";

export const TelemetryProvenanceSchema = z.enum(["measured", "estimated", "unavailable"]);
export type TelemetryProvenance = z.infer<typeof TelemetryProvenanceSchema>;

export const TelemetryValueSchema = z.object({
  value: z.union([z.number(), z.string(), z.null()]),
  unit: z.string().optional(),
  provenance: TelemetryProvenanceSchema,
  observedAt: z.string().datetime(),
});
export type TelemetryValue = z.infer<typeof TelemetryValueSchema>;

export const AgentStatusSchema = z.enum([
  "idle",
  "running",
  "awaiting_approval",
  "offline",
  "unknown",
]);
export type AgentStatus = z.infer<typeof AgentStatusSchema>;

export const AgentProfileSchema = z.object({
  slug: z.string().min(1).max(128).regex(/^[a-zA-Z0-9._-]+$/),
  displayName: z.string().min(1),
  description: z.string().default(""),
  sectionId: z.string().nullable().default(null),
  sectionName: z.string().nullable().default(null),
  model: z.string().nullable().default(null),
  provider: z.string().nullable().default(null),
  skills: z.array(z.string()).default([]),
  status: AgentStatusSchema.default("unknown"),
  isChiefOfStaff: z.boolean().default(false),
  activeRunCount: z.number().int().nonnegative().default(0),
});
export type AgentProfile = z.infer<typeof AgentProfileSchema>;

export const HermesCapabilitiesSchema = z.object({
  hermesVersion: z.string().nullable().default(null),
  gatewayReachable: z.boolean(),
  runsApi: z.boolean(),
  profileMultiplexing: z.boolean(),
  roomGrants: z.boolean(),
  kanbanCli: z.boolean(),
  projectsCli: z.boolean(),
  jobsApi: z.boolean(),
  teammatesPlugin: z.boolean(),
  probedAt: z.string().datetime(),
});
export type HermesCapabilities = z.infer<typeof HermesCapabilitiesSchema>;

export const ApprovalPolicyTierSchema = z.enum(["strict", "standard", "high_autonomy"]);
export type ApprovalPolicyTier = z.infer<typeof ApprovalPolicyTierSchema>;

export const ApprovalRiskLevelSchema = z.enum(["low", "medium", "high", "critical"]);
export type ApprovalRiskLevel = z.infer<typeof ApprovalRiskLevelSchema>;

export const ApprovalStatusSchema = z.enum(["pending", "approved", "denied", "expired"]);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export const ApprovalRequestSchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  profileSlug: z.string().min(1),
  projectId: z.string().nullable().default(null),
  actionType: z.string().min(1),
  summary: z.string().min(1),
  resourceTarget: z.string().min(1),
  riskLevel: ApprovalRiskLevelSchema,
  payloadHash: z.string().min(16),
  nonce: z.string().min(16),
  status: ApprovalStatusSchema,
  requestedBy: z.string().min(1),
  decidedByOid: z.string().nullable().default(null),
  decisionReason: z.string().nullable().default(null),
  expiresAt: z.string().datetime(),
  createdAt: z.string().datetime(),
  decidedAt: z.string().datetime().nullable().default(null),
});
export type ApprovalRequest = z.infer<typeof ApprovalRequestSchema>;

export const ApprovalDecisionInputSchema = z.object({
  decision: z.enum(["approved", "denied"]),
  nonce: z.string().min(16),
  reason: z.string().max(1000).optional(),
});
export type ApprovalDecisionInput = z.infer<typeof ApprovalDecisionInputSchema>;

export const CreateRunInputSchema = z.object({
  profileSlug: z.string().min(1).max(128).regex(/^[a-zA-Z0-9._-]+$/),
  prompt: z.string().min(1).max(64_000),
  projectId: z.string().optional(),
  sessionKey: z.string().max(256).optional(),
  idempotencyKey: z.string().min(1).max(256).optional(),
  correlationId: z.string().max(128).optional(),
});
export type CreateRunInput = z.infer<typeof CreateRunInputSchema>;

export const RunStatusSchema = z.object({
  runId: z.string().min(1),
  profileSlug: z.string().min(1),
  status: z.enum([
    "queued",
    "running",
    "awaiting_approval",
    "awaiting_clarification",
    "completed",
    "failed",
    "cancelled",
  ]),
  sessionId: z.string().nullable().default(null),
  outputText: z.string().nullable().default(null),
  error: z.string().nullable().default(null),
  startedAt: z.string().datetime().nullable().default(null),
  completedAt: z.string().datetime().nullable().default(null),
});
export type RunStatus = z.infer<typeof RunStatusSchema>;

export const RunEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("delta"),
    runId: z.string(),
    text: z.string(),
    timestamp: z.string().datetime(),
  }),
  z.object({
    type: z.literal("tool_call"),
    runId: z.string(),
    toolName: z.string(),
    summary: z.string().optional(),
    timestamp: z.string().datetime(),
  }),
  z.object({
    type: z.literal("tool_result"),
    runId: z.string(),
    toolName: z.string(),
    ok: z.boolean(),
    summary: z.string().optional(),
    timestamp: z.string().datetime(),
  }),
  z.object({
    type: z.literal("approval_required"),
    runId: z.string(),
    approvalId: z.string(),
    actionType: z.string(),
    summary: z.string(),
    resourceTarget: z.string(),
    riskLevel: ApprovalRiskLevelSchema,
    timestamp: z.string().datetime(),
  }),
  z.object({
    type: z.literal("clarify_required"),
    runId: z.string(),
    question: z.string(),
    timestamp: z.string().datetime(),
  }),
  z.object({
    type: z.literal("completed"),
    runId: z.string(),
    outputText: z.string(),
    timestamp: z.string().datetime(),
  }),
  z.object({
    type: z.literal("failed"),
    runId: z.string(),
    error: z.string(),
    timestamp: z.string().datetime(),
  }),
  z.object({
    type: z.literal("cancelled"),
    runId: z.string(),
    timestamp: z.string().datetime(),
  }),
  z.object({
    type: z.literal("heartbeat"),
    runId: z.string(),
    timestamp: z.string().datetime(),
  }),
]);
export type RunEvent = z.infer<typeof RunEventSchema>;

export const ProjectContextSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1).max(128).regex(/^[a-z0-9-]+$/),
  name: z.string().min(1).max(200),
  description: z.string().default(""),
  status: z.enum(["active", "paused", "archived"]).default("active"),
  priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
  hermesProjectSlug: z.string().nullable().default(null),
  hermesKanbanBoard: z.string().nullable().default(null),
  teamsChannelId: z.string().nullable().default(null),
  teamsTeamId: z.string().nullable().default(null),
  localWorkspacePath: z.string().nullable().default(null),
  gitRepoPath: z.string().nullable().default(null),
  sharepointSiteId: z.string().nullable().default(null),
  approvalPolicy: ApprovalPolicyTierSchema.default("standard"),
  chiefAgentSlug: z.string().default("chief-of-staff"),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ProjectContext = z.infer<typeof ProjectContextSchema>;

export const TunnelProviderTypeSchema = z.enum(["tailscale", "cloudflare", "devtunnel", "none"]);
export type TunnelProviderType = z.infer<typeof TunnelProviderTypeSchema>;

export const TunnelStatusSchema = z.object({
  provider: TunnelProviderTypeSchema,
  connected: z.boolean(),
  publicUrl: z.string().url().nullable(),
  lastCheckedAt: z.string().datetime(),
  detail: z.string().optional(),
});
export type TunnelStatus = z.infer<typeof TunnelStatusSchema>;

export const HealthDetailedSchema = z.object({
  status: z.enum(["healthy", "degraded", "offline"]),
  serviceVersion: z.string(),
  hermes: HermesCapabilitiesSchema,
  tunnel: TunnelStatusSchema,
  discoveredAgentsCount: TelemetryValueSchema,
  pendingApprovalsCount: TelemetryValueSchema,
  activeRunsCount: TelemetryValueSchema,
  checkedAt: z.string().datetime(),
});
export type HealthDetailed = z.infer<typeof HealthDetailedSchema>;

export function buildOpenApiDocument(serverUrl = "http://127.0.0.1:3978"): Record<string, unknown> {
  return {
    openapi: "3.1.0",
    info: {
      title: "Hermes 365 Integration Service API",
      version: "0.1.0",
      description:
        "Local-first Microsoft Teams collaboration API over an existing Hermes Agent v0.23.1 installation.",
    },
    servers: [{ url: serverUrl }],
    components: {
      securitySchemes: {
        entraBearer: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description: "Microsoft Entra ID JWT (single-tenant, owner-allowlisted).",
        },
      },
    },
    security: [{ entraBearer: [] }],
    paths: {
      "/healthz": {
        get: {
          summary: "Minimal public liveness check",
          security: [],
          responses: { "200": { description: "Service is alive" } },
        },
      },
      "/api/v1/health": {
        get: {
          summary: "Detailed authenticated health, Hermes capabilities, and tunnel status",
          responses: { "200": { description: "Detailed health status" } },
        },
      },
      "/api/v1/agents": {
        get: {
          summary: "List discovered local Hermes agent profiles (secrets never read)",
          responses: { "200": { description: "Array of AgentProfile objects" } },
        },
      },
      "/api/v1/agents/{slug}": {
        get: {
          summary: "Get details for a specific Hermes agent profile",
          parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            "200": { description: "AgentProfile" },
            "404": { description: "Profile not found" },
          },
        },
      },
      "/api/v1/runs": {
        post: {
          summary: "Start an idempotent asynchronous Hermes agent run",
          responses: { "202": { description: "Run accepted" } },
        },
      },
      "/api/v1/runs/{runId}/events": {
        get: {
          summary: "Stream live SSE events for an active Hermes run",
          parameters: [
            { name: "runId", in: "path", required: true, schema: { type: "string" } },
            { name: "profile", in: "query", required: true, schema: { type: "string" } },
          ],
          responses: { "200": { description: "text/event-stream of RunEvent JSON payloads" } },
        },
      },
      "/api/v1/approvals": {
        get: {
          summary: "List pending approval requests",
          responses: { "200": { description: "Array of ApprovalRequest objects" } },
        },
      },
      "/api/v1/approvals/{id}/decide": {
        post: {
          summary: "Approve or deny a pending approval request (nonce-protected, atomic, updates Teams card in-place)",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            "200": { description: "Approval decision recorded and forwarded to Hermes" },
            "409": { description: "Already decided, expired, or invalid nonce" },
          },
        },
      },
      "/api/v1/models/options": { get: { summary: "List live Hermes model providers and models" } },
      "/api/v1/agents/{slug}/model": { patch: { summary: "Change default model/provider for a Hermes profile" } },
      "/api/v1/agents/{slug}/sessions": { get: { summary: "List profile sessions" }, post: { summary: "Create profile session" } },
      "/api/v1/agents/{slug}/skills": { get: { summary: "Inspect profile skills" } },
      "/api/v1/agents/{slug}/toolsets": { get: { summary: "Inspect profile toolsets" } },
      "/api/v1/events": { get: { summary: "Real-time cross-surface SSE Event Bus" } },
      "/api/v1/projects": { get: { summary: "List projects" }, post: { summary: "Create or update project" } },
      "/api/v1/projects/import-hermes": { post: { summary: "Idempotently import local Hermes projects" } },
      "/api/v1/projects/{id}/kanban": { get: { summary: "List Kanban tasks for project" } },
      "/api/v1/projects/{id}/kanban/swarm": { post: { summary: "Launch native Hermes Kanban Swarm" } },
      "/api/v1/projects/{id}/discussions": { post: { summary: "Run bounded multi-agent discussion" } },
      "/api/v1/projects/{id}/decisions": { get: { summary: "List project decisions" }, post: { summary: "Record decision" } },
      "/api/v1/projects/{id}/worktrees": { get: { summary: "List Git worktrees" } },
      "/api/v1/jobs": { get: { summary: "List scheduled Hermes jobs" }, post: { summary: "Create scheduled job" } },
      "/api/v1/system/{action}": { post: { summary: "Emergency pause or resume Hermes dispatch" } },
      "/api/v1/system/backup": { post: { summary: "Trigger hot SQLite backup snapshot" } },
      "/api/v1/principals": { get: { summary: "List RBAC principals" }, post: { summary: "Add/update principal" } },
      "/api/v1/m365/calendar/upcoming": { get: { summary: "Read upcoming Outlook calendar events" } },
      "/api/v1/m365/sharepoint/sites": { get: { summary: "Search SharePoint sites" } },
      "/api/v1/m365/planner/plans": { get: { summary: "List Microsoft Planner plans" } },
    },
  };
}
