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

export const AgentStatusSchema = z.enum(["idle", "running", "awaiting_approval", "offline", "unknown"]);
export type AgentStatus = z.infer<typeof AgentStatusSchema>;

export const AgentProfileSchema = z.object({
  slug: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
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
  // Canonical session authority advertises POST /v1/runs/{id}/resolve-unknown
  // (features.run_unknown_resolution) for acknowledging "unknown" runs.
  runUnknownResolution: z.boolean().default(false),
  // Additional gateway feature flags surfaced for Diagnostics (all default
  // false so older probe payloads and test fixtures stay valid).
  runsIdempotency: z.boolean().default(false),
  reasoningStreaming: z.boolean().default(false),
  sessionChat: z.boolean().default(false),
  corsEnabled: z.boolean().default(false),
  probedAt: z.string().datetime(),
});
export type HermesCapabilities = z.infer<typeof HermesCapabilitiesSchema>;
