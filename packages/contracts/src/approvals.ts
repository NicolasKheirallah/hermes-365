import { z } from "zod";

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
  forwardingStatus: z.enum(["pending", "forwarded", "dead"]).default("forwarded"),
  forwardedAt: z.string().datetime().nullable().default(null),
  forwardAttempts: z.coerce.number().int().min(0).default(0),
  nextForwardAt: z.string().datetime().nullable().default(null),
});
export type ApprovalRequest = z.infer<typeof ApprovalRequestSchema>;

export const ApprovalDecisionInputSchema = z.object({
  decision: z.enum(["approved", "denied"]),
  nonce: z.string().min(16),
  reason: z.string().max(1000).optional(),
});
export type ApprovalDecisionInput = z.infer<typeof ApprovalDecisionInputSchema>;
