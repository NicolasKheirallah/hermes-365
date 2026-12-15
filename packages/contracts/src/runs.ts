import { z } from "zod";
import { ApprovalRiskLevelSchema } from "./approvals.js";

export const CreateRunInputSchema = z.object({
  profileSlug: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  prompt: z.string().min(1).max(64_000),
  projectId: z.string().optional(),
  sessionKey: z.string().max(256).optional(),
  idempotencyKey: z.string().min(1).max(256).optional(),
  correlationId: z.string().max(128).optional(),
});
export type CreateRunInput = z.infer<typeof CreateRunInputSchema>;

export const RunUsageSchema = z.object({
  inputTokens: z.coerce.number().int().min(0).optional(),
  outputTokens: z.coerce.number().int().min(0).optional(),
  totalTokens: z.coerce.number().int().min(0).optional(),
  cacheReadTokens: z.coerce.number().int().min(0).optional(),
  cacheWriteTokens: z.coerce.number().int().min(0).optional(),
  reasoningTokens: z.coerce.number().int().min(0).optional(),
  /** Model that produced the run, when the payload carries it (cost attribution). */
  model: z.string().max(128).optional(),
});
export type RunUsage = z.infer<typeof RunUsageSchema>;

export const RunStatusSchema = z.object({
  runId: z.string().min(1),
  profileSlug: z.string().min(1),
  status: z.enum([
    "queued",
    "running",
    "awaiting_approval",
    "awaiting_clarification",
    // Canonical-authority gateways report "unknown" after an owner restart
    // claimed the turn but lost its outcome. Non-terminal: later turns in
    // the session pause until the run is acknowledged via resolve-unknown.
    "unknown",
    "completed",
    "failed",
    "cancelled",
  ]),
  // Resolve-unknown identity, present on canonical-authority run payloads.
  // Required to acknowledge an "unknown" run; absent on legacy gateways.
  admissionId: z.string().min(1).optional(),
  executionGeneration: z.number().int().min(0).optional(),
  sessionId: z.string().nullable().default(null),
  outputText: z.string().nullable().default(null),
  error: z.string().nullable().default(null),
  startedAt: z.string().datetime().nullable().default(null),
  completedAt: z.string().datetime().nullable().default(null),
  usage: RunUsageSchema.optional(),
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
    usage: RunUsageSchema.optional(),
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
  // Synthesized by the Hermes 365 service (never emitted by the Hermes
  // gateway) when a pinned stream hits its server-side max lifetime: the
  // run continues upstream, but this stream ends here (audit REL-1).
  z.object({
    type: z.literal("stream_expired"),
    runId: z.string(),
    error: z.string(),
    timestamp: z.string().datetime(),
  }),
]);
export type RunEvent = z.infer<typeof RunEventSchema>;
