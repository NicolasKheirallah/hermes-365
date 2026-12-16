import { z } from "zod";
import { ApprovalRiskLevelSchema } from "./approvals.js";

/**
 * Per-request model overrides accepted by the Hermes gateway on
 * POST /v1/runs and session-chat routes (gateway/platforms/
 * api_server_request_options.py). `reasoningEffort: "none"` (or
 * reasoningEnabled: false) disables reasoning for the turn.
 */
export const ModelOptionsSchema = z.object({
  reasoningEffort: z.enum(["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]).optional(),
  reasoningEnabled: z.boolean().optional(),
  serviceTier: z.string().min(1).max(64).optional(),
  fast: z.boolean().optional(),
});
export type ModelOptions = z.infer<typeof ModelOptionsSchema>;

/**
 * Turn author label accepted by the gateway on POST /v1/runs
 * (agent/turn_author.py: {id, name, is_bot}). Labels memory only.
 */
export const TurnAuthorSchema = z.object({
  id: z.string().min(1).max(256).optional(),
  name: z.string().min(1).max(256).optional(),
  isBot: z.boolean().optional(),
});
export type TurnAuthor = z.infer<typeof TurnAuthorSchema>;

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
  /** Per-run model/provider override (gateway honors provider always; bare model on native endpoints). */
  model: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[a-zA-Z0-9._:/-]+$/)
    .optional(),
  provider: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/)
    .optional(),
  modelOptions: ModelOptionsSchema.optional(),
  /** Ephemeral system prompt for this run only. */
  instructions: z.string().max(16_000).optional(),
  author: TurnAuthorSchema.optional(),
  conversationHistory: z
    .array(z.object({ role: z.enum(["user", "assistant", "system"]), content: z.string().max(64_000) }))
    .max(200)
    .optional(),
  previousResponseId: z.string().min(1).max(256).optional(),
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

/**
 * One pending approval/clarify prompt on a canonical-authority run
 * (run_projection "pending_controls"). Carries the prompt_id the
 * gateway requires to answer it (respond_run: exactly
 * {request_id, execution_generation, choice|answer}).
 */
export const PendingRunControlSchema = z.object({
  kind: z.string().min(1),
  promptId: z.string().min(1),
  executionGeneration: z.number().int().min(0).optional(),
  question: z.string().optional(),
  command: z.string().optional(),
  description: z.string().optional(),
  choices: z.array(z.string()).default([]),
});
export type PendingRunControl = z.infer<typeof PendingRunControlSchema>;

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
  /** Pending approval/clarify prompts (authority projection); [] on legacy gateways. */
  pendingControls: z.array(PendingRunControlSchema).default([]),
});
export type RunStatus = z.infer<typeof RunStatusSchema>;

// Gateway SSE frames carry a monotonically increasing `seq` (also sent as
// the SSE `id:` line) used for Last-Event-ID resume. Optional so internally
// synthesized events (stream_expired) and older gateways stay valid.
const SeqField = { seq: z.number().int().min(0).optional() } as const;

export const RunEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("delta"),
    runId: z.string(),
    text: z.string(),
    timestamp: z.string().datetime(),
    ...SeqField,
  }),
  z.object({
    type: z.literal("tool_call"),
    runId: z.string(),
    toolName: z.string(),
    summary: z.string().optional(),
    timestamp: z.string().datetime(),
    ...SeqField,
  }),
  z.object({
    type: z.literal("tool_result"),
    runId: z.string(),
    toolName: z.string(),
    ok: z.boolean(),
    summary: z.string().optional(),
    timestamp: z.string().datetime(),
    ...SeqField,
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
    ...SeqField,
    /** Gateway request_id (tools/approval_gateway_wait uuid) — required to answer under canonical authority. */
    requestId: z.string().optional(),
    executionGeneration: z.number().int().min(0).optional(),
    /** Choices the gateway offers for this prompt (subset of once|session|always|deny). */
    choices: z.array(z.string()).optional(),
    /** Redacted flagged command/description as emitted on approval.request (gateway-redacted). */
    command: z.string().optional(),
    description: z.string().optional(),
  }),
  z.object({
    type: z.literal("clarify_required"),
    runId: z.string(),
    question: z.string(),
    timestamp: z.string().datetime(),
    ...SeqField,
    requestId: z.string().optional(),
    executionGeneration: z.number().int().min(0).optional(),
    choices: z.array(z.string()).optional(),
    multiSelect: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("reasoning"),
    runId: z.string(),
    text: z.string(),
    timestamp: z.string().datetime(),
    ...SeqField,
  }),
  z.object({
    type: z.literal("replay_truncated"),
    runId: z.string(),
    timestamp: z.string().datetime(),
    ...SeqField,
    oldestRetainedSeq: z.number().int().min(0).optional(),
    requestedSeq: z.number().int().min(0).optional(),
  }),
  z.object({
    type: z.literal("completed"),
    runId: z.string(),
    outputText: z.string(),
    timestamp: z.string().datetime(),
    usage: RunUsageSchema.optional(),
    ...SeqField,
  }),
  z.object({
    type: z.literal("failed"),
    runId: z.string(),
    error: z.string(),
    timestamp: z.string().datetime(),
    ...SeqField,
  }),
  z.object({
    type: z.literal("cancelled"),
    runId: z.string(),
    timestamp: z.string().datetime(),
    ...SeqField,
  }),
  z.object({
    type: z.literal("heartbeat"),
    runId: z.string(),
    timestamp: z.string().datetime(),
    ...SeqField,
  }),
  // Synthesized by the Hermes 365 service (never emitted by the Hermes
  // gateway) when a pinned stream hits its server-side max lifetime: the
  // run continues upstream, but this stream ends here (audit REL-1).
  z.object({
    type: z.literal("stream_expired"),
    runId: z.string(),
    error: z.string(),
    timestamp: z.string().datetime(),
    ...SeqField,
  }),
]);
export type RunEvent = z.infer<typeof RunEventSchema>;
