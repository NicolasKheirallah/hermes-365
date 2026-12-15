import { z } from "zod";
import { HermesCapabilitiesSchema, TelemetryValueSchema } from "./agents.js";
import { ApprovalPolicyTierSchema } from "./approvals.js";

export const ProjectContextSchema = z.object({
  id: z.string().min(1),
  slug: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-z0-9-]+$/),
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
  plannerPlanId: z.string().nullable().default(null),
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
  dbIntegrity: z
    .object({
      ok: z.boolean(),
      issueCount: z.coerce.number().int().min(0),
      checkedAt: z.string().datetime(),
      error: z.string().optional(),
    })
    .optional(),
  principal: z
    .object({
      oid: z.string(),
      role: z.enum(["owner", "collaborator", "viewer"]),
    })
    .optional(),
  tokenUsage: z
    .object({
      inputTokens: z.coerce.number().int().min(0),
      outputTokens: z.coerce.number().int().min(0),
      totalTokens: z.coerce.number().int().min(0),
      cacheReadTokens: z.coerce.number().int().min(0).optional(),
      cacheWriteTokens: z.coerce.number().int().min(0).optional(),
      reasoningTokens: z.coerce.number().int().min(0).optional(),
      runsObserved: z.coerce.number().int().min(0),
      provenance: z.enum(["measured", "estimated", "unavailable"]),
      /** True when totals history is partial (corrupt persisted blob reset; audit TEST-10). */
      partial: z.boolean().optional(),
      /** Operator-price-table estimate over priced ledger rows (USD). Null when no priced rows exist. */
      estimatedCostUsd: z.number().min(0).nullable().optional(),
      costProvenance: z.enum(["estimated", "unavailable"]).optional(),
      /** Ledger runs excluded from the estimate (no model captured or no price configured). */
      unpricedRuns: z.coerce.number().int().min(0).optional(),
      /** Priced-model runs whose cache tokens priced at $0 (no cache price configured). */
      unpricedCacheRuns: z.coerce.number().int().min(0).optional(),
      observedAt: z.string().datetime(),
      note: z.string().optional(),
      byProfile: z
        .record(
          z.string(),
          z.object({
            inputTokens: z.coerce.number().int().min(0),
            outputTokens: z.coerce.number().int().min(0),
            totalTokens: z.coerce.number().int().min(0),
            cacheReadTokens: z.coerce.number().int().min(0).optional(),
            cacheWriteTokens: z.coerce.number().int().min(0).optional(),
            reasoningTokens: z.coerce.number().int().min(0).optional(),
            runs: z.coerce.number().int().min(0),
          }),
        )
        .optional(),
      byProject: z
        .record(
          z.string(),
          z.object({
            inputTokens: z.coerce.number().int().min(0),
            outputTokens: z.coerce.number().int().min(0),
            totalTokens: z.coerce.number().int().min(0),
            cacheReadTokens: z.coerce.number().int().min(0).optional(),
            cacheWriteTokens: z.coerce.number().int().min(0).optional(),
            reasoningTokens: z.coerce.number().int().min(0).optional(),
            runs: z.coerce.number().int().min(0),
          }),
        )
        .optional(),
      byModel: z
        .record(
          z.string(),
          z.object({
            inputTokens: z.coerce.number().int().min(0),
            outputTokens: z.coerce.number().int().min(0),
            totalTokens: z.coerce.number().int().min(0),
            cacheReadTokens: z.coerce.number().int().min(0).optional(),
            cacheWriteTokens: z.coerce.number().int().min(0).optional(),
            reasoningTokens: z.coerce.number().int().min(0).optional(),
            runs: z.coerce.number().int().min(0),
          }),
        )
        .optional(),
    })
    .optional(),
});
export type HealthDetailed = z.infer<typeof HealthDetailedSchema>;
