import { z } from "zod";

// ── Route request body schemas ──────────────────────────────────────────────
// Single source of truth for /api/v1 request bodies previously defined
// inline in the integration-service route modules. Definitions are verbatim
// moves (identical constraints, defaults, and refinements).

export const UpdateAgentModelBodySchema = z.object({
  model: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[a-zA-Z0-9._:/-]+$/),
  provider: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .optional(),
});
export type UpdateAgentModelBody = z.infer<typeof UpdateAgentModelBodySchema>;

export const CreateSessionBodySchema = z.object({
  title: z.string().max(200).optional(),
  model: z.string().max(128).optional(),
});
export type CreateSessionBody = z.infer<typeof CreateSessionBodySchema>;

export const UpdateSessionBodySchema = z.object({
  title: z.string().max(200).optional(),
});
export type UpdateSessionBody = z.infer<typeof UpdateSessionBodySchema>;

export const SessionModelBodySchema = z.object({
  model: z.string().min(1).max(200),
});
export type SessionModelBody = z.infer<typeof SessionModelBodySchema>;

export const InstallSkillBodySchema = z.object({
  identifier: z.string().min(1).max(500),
  category: z.string().max(128).optional(),
  name: z.string().max(200).optional(),
  confirmed: z.boolean(),
});
export type InstallSkillBody = z.infer<typeof InstallSkillBodySchema>;

export const UpdateMemoryBodySchema = z.object({
  fileName: z.enum(["MEMORY.md", "USER.md"]),
  content: z.string().max(200_000),
});
export type UpdateMemoryBody = z.infer<typeof UpdateMemoryBodySchema>;

export const SetChiefOfStaffBodySchema = z.object({
  profileSlug: z.string().regex(/^[a-zA-Z0-9._-]+$/),
});
export type SetChiefOfStaffBody = z.infer<typeof SetChiefOfStaffBodySchema>;

export const DiscussionBodySchema = z.object({
  topic: z.string().min(1).max(4000),
  participants: z.array(z.string().min(1)).min(2).max(6),
  rounds: z.number().int().min(1).max(3).default(1),
  synthesizerSlug: z.string().optional(),
});
export type DiscussionBody = z.infer<typeof DiscussionBodySchema>;

export const DecisionBodySchema = z.object({
  title: z.string().min(1).max(300),
  rationale: z.string().min(1).max(16_000),
  sourceUrl: z.string().url().optional(),
});
export type DecisionBody = z.infer<typeof DecisionBodySchema>;

export const KanbanSwarmBodySchema = z.object({
  goal: z.string().min(1).max(4000),
});
export type KanbanSwarmBody = z.infer<typeof KanbanSwarmBodySchema>;

// Values forwarded to the Hermes CLI as option values must not look like
// flags (argparse would parse a leading "-" as a new option).
const noLeadingDashKanban = (v: string) => !v.startsWith("-");

export const CreateKanbanTaskBodySchema = z.object({
  title: z.string().min(1).max(300),
  body: z.string().max(16_000).optional(),
  assignee: z.string().max(128).optional(),
  // Hermes priority is an integer tiebreaker (higher runs earlier).
  priority: z.number().int().min(-1_000_000).max(1_000_000).optional(),
  parents: z.array(z.string().min(1).max(128)).max(20).optional(),
  triage: z.boolean().optional(),
  workspace: z
    .string()
    .max(1024)
    .refine(
      (v) => /^(scratch|worktree(:.+)?|dir:.+)$/.test(v),
      "workspace must be scratch, worktree, worktree:<path>, or dir:<path>",
    )
    .optional(),
  branch: z.string().min(1).max(200).refine(noLeadingDashKanban, 'must not start with "-"').optional(),
  project: z.string().min(1).max(128).optional(),
  tenant: z.string().min(1).max(128).optional(),
  idempotencyKey: z.string().min(1).max(128).refine(noLeadingDashKanban, 'must not start with "-"').optional(),
  maxRuntime: z.string().min(1).max(32).refine(noLeadingDashKanban, 'must not start with "-"').optional(),
  createdBy: z.string().min(1).max(128).refine(noLeadingDashKanban, 'must not start with "-"').optional(),
  skills: z.array(z.string().min(1).max(128)).max(20).optional(),
  maxRetries: z.number().int().min(0).max(100).optional(),
  model: z.string().min(1).max(200).refine(noLeadingDashKanban, 'must not start with "-"').optional(),
  provider: z.string().min(1).max(128).refine(noLeadingDashKanban, 'must not start with "-"').optional(),
  completionContract: z.string().min(1).max(512).refine(noLeadingDashKanban, 'must not start with "-"').optional(),
  goal: z.boolean().optional(),
  goalMaxTurns: z.number().int().min(1).max(200).optional(),
  initialStatus: z.enum(["blocked", "running"]).optional(),
});
export type CreateKanbanTaskBody = z.infer<typeof CreateKanbanTaskBodySchema>;

export const KanbanTaskCommentBodySchema = z.object({
  comment: z.string().min(1).max(8000),
});
export type KanbanTaskCommentBody = z.infer<typeof KanbanTaskCommentBodySchema>;

export const KanbanTaskAssignBodySchema = z.object({
  assignee: z.string().min(1).max(128),
});
export type KanbanTaskAssignBody = z.infer<typeof KanbanTaskAssignBodySchema>;

export const KanbanLinkBodySchema = z.object({
  parentId: z.string().min(1).max(128),
});
export type KanbanLinkBody = z.infer<typeof KanbanLinkBodySchema>;

export const KanbanUnlinkBodySchema = z.object({
  parentId: z.string().min(1).max(128),
});
export type KanbanUnlinkBody = z.infer<typeof KanbanUnlinkBodySchema>;

// Values forwarded to the Hermes CLI as trailing positionals must not look
// like flags (argparse would parse a leading "-" as a new option).
const noLeadingDash = (v: string) => !v.startsWith("-");

export const KanbanScheduleBodySchema = z.object({
  reason: z.string().max(500).refine(noLeadingDash, 'must not start with "-"').optional(),
});
export type KanbanScheduleBody = z.infer<typeof KanbanScheduleBodySchema>;

export const KanbanRequestChangesBodySchema = z.object({
  reason: z.string().min(1).max(2000).refine(noLeadingDash, 'must not start with "-"'),
});
export type KanbanRequestChangesBody = z.infer<typeof KanbanRequestChangesBodySchema>;

export const KanbanReopenReviewBodySchema = z.object({
  reason: z.string().max(2000).optional(),
});
export type KanbanReopenReviewBody = z.infer<typeof KanbanReopenReviewBodySchema>;

export const KanbanPromoteBodySchema = z.object({
  reason: z.string().max(500).refine(noLeadingDash, 'must not start with "-"').optional(),
});
export type KanbanPromoteBody = z.infer<typeof KanbanPromoteBodySchema>;

export const KanbanSetModelBodySchema = z.object({
  model: z.string().max(200).refine(noLeadingDash, 'must not start with "-"').nullable().optional(),
  provider: z.string().max(128).refine(noLeadingDash, 'must not start with "-"').optional(),
});
export type KanbanSetModelBody = z.infer<typeof KanbanSetModelBodySchema>;

export const KanbanClaimBodySchema = z.object({
  ttlSeconds: z.number().int().min(30).max(86_400).optional(),
});
export type KanbanClaimBody = z.infer<typeof KanbanClaimBodySchema>;

export const EditKanbanTaskBodySchema = z.object({
  title: z.string().min(1).max(300).optional(),
  body: z.string().max(16_000).optional(),
  priority: z.number().int().min(-1_000_000).max(1_000_000).optional(),
  result: z.string().max(16_000).optional(),
  summary: z.string().max(16_000).optional(),
  metadata: z
    .string()
    .max(16_000)
    .refine((v) => {
      try {
        const parsed: unknown = JSON.parse(v);
        return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
      } catch {
        return false;
      }
    }, "metadata must be a JSON object string")
    .optional(),
});
export type EditKanbanTaskBody = z.infer<typeof EditKanbanTaskBodySchema>;

export const KanbanCompleteBodySchema = z.object({
  result: z.string().max(16_000).optional(),
  summary: z.string().max(16_000).optional(),
  metadata: EditKanbanTaskBodySchema.shape.metadata,
  force: z.boolean().optional(),
});
export type KanbanCompleteBody = z.infer<typeof KanbanCompleteBodySchema>;

export const KanbanBatchBodySchema = z.object({
  action: z.enum(["complete", "archive"]),
  taskIds: z.array(z.string().min(1).max(128)).min(1).max(100),
  result: z.string().max(16_000).optional(),
  summary: z.string().max(16_000).optional(),
  metadata: EditKanbanTaskBodySchema.shape.metadata,
  force: z.boolean().optional(),
});
export type KanbanBatchBody = z.infer<typeof KanbanBatchBodySchema>;

export const KanbanReclaimBodySchema = z.object({
  reason: z.string().max(500).refine(noLeadingDashKanban, 'must not start with "-"').optional(),
});
export type KanbanReclaimBody = z.infer<typeof KanbanReclaimBodySchema>;

export const KanbanReassignBodySchema = z.object({
  assignee: z.string().min(1).max(128),
  reclaim: z.boolean().optional(),
  reason: z.string().max(500).refine(noLeadingDashKanban, 'must not start with "-"').optional(),
});
export type KanbanReassignBody = z.infer<typeof KanbanReassignBodySchema>;

export const KanbanAttachBodySchema = z.object({
  path: z.string().min(1).max(2048),
  name: z.string().max(255).optional(),
  contentType: z.string().max(128).optional(),
  author: z.string().max(128).optional(),
});
export type KanbanAttachBody = z.infer<typeof KanbanAttachBodySchema>;

export const KanbanNotifySubscribeBodySchema = z.object({
  platform: z.string().min(1).max(64).refine(noLeadingDashKanban, 'must not start with "-"'),
  chatId: z.string().min(1).max(512).refine(noLeadingDashKanban, 'must not start with "-"'),
  threadId: z.string().max(512).optional(),
  userId: z.string().max(512).optional(),
  userIdAlt: z.string().max(512).optional(),
  chatType: z.enum(["dm", "group", "channel", "thread"]).optional(),
  parentChatId: z.string().max(512).optional(),
  guildId: z.string().max(512).optional(),
  notifierProfile: z.string().max(128).optional(),
  deliveryMode: z.enum(["notify", "notify+wake", "wake"]).optional(),
});
export type KanbanNotifySubscribeBody = z.infer<typeof KanbanNotifySubscribeBodySchema>;

export const KanbanNotifyUnsubscribeBodySchema = z.object({
  platform: z.string().min(1).max(64),
  chatId: z.string().min(1).max(512),
  threadId: z.string().max(512).optional(),
});
export type KanbanNotifyUnsubscribeBody = z.infer<typeof KanbanNotifyUnsubscribeBodySchema>;

export const KanbanDispatchBodySchema = z.object({
  dryRun: z.boolean().optional(),
  max: z.number().int().min(0).max(100).optional(),
  failureLimit: z.number().int().min(0).max(100).optional(),
});
export type KanbanDispatchBody = z.infer<typeof KanbanDispatchBodySchema>;

export const KanbanGcBodySchema = z.object({
  eventRetentionDays: z.number().int().min(0).max(3650).optional(),
  logRetentionDays: z.number().int().min(0).max(3650).optional(),
});
export type KanbanGcBody = z.infer<typeof KanbanGcBodySchema>;

export const CreateKanbanBoardBodySchema = z.object({
  slug: z.string().min(1).max(128),
  name: z.string().max(200).optional(),
  description: z.string().max(1000).optional(),
  icon: z.string().max(16).optional(),
  color: z.string().max(32).optional(),
  defaultWorkdir: z.string().max(2048).optional(),
});
export type CreateKanbanBoardBody = z.infer<typeof CreateKanbanBoardBodySchema>;

export const KanbanBoardRenameBodySchema = z.object({
  name: z.string().min(1).max(200),
});
export type KanbanBoardRenameBody = z.infer<typeof KanbanBoardRenameBodySchema>;

export const KanbanBoardWorkdirBodySchema = z.object({
  path: z
    .string()
    .max(2048)
    .refine((v) => v.startsWith("/") || /^[A-Za-z]:[\\/]/.test(v), "path must be absolute")
    .optional(),
});
export type KanbanBoardWorkdirBody = z.infer<typeof KanbanBoardWorkdirBodySchema>;

export const KanbanBoardTransferBodySchema = z.object({
  path: z.string().min(1).max(2048),
  asSlug: z.string().max(128).optional(),
  // Required (true) by the import route — parity with restore/publish/install
  // confirmation gates. Export does not require it.
  confirmed: z.boolean().optional(),
});
export type KanbanBoardTransferBody = z.infer<typeof KanbanBoardTransferBodySchema>;

export const SharePointPublishBodySchema = z.object({
  path: z.string().min(1).max(300),
  content: z.string().max(500_000),
  confirmed: z.boolean(),
});
export type SharePointPublishBody = z.infer<typeof SharePointPublishBodySchema>;

export const TeamsActivityNotificationBodySchema = z.object({
  topicValue: z.string().min(1).max(200),
  previewText: z.string().min(1).max(500),
  webUrl: z.string().url(),
});
export type TeamsActivityNotificationBody = z.infer<typeof TeamsActivityNotificationBodySchema>;

export const UpsertProjectBodySchema = z.object({
  id: z.string().optional(),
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
  approvalPolicy: z.enum(["strict", "standard", "high_autonomy"]).default("standard"),
  chiefAgentSlug: z.string().default("chief-of-staff"),
});
export type UpsertProjectBody = z.infer<typeof UpsertProjectBodySchema>;

export const PlannerPushBodySchema = z.object({
  planId: z.string().min(1),
  bucketId: z.string().min(1),
  title: z.string().min(1),
  kanbanTaskId: z.string().min(1),
  dueDateTime: z.string().optional(),
});
export type PlannerPushBody = z.infer<typeof PlannerPushBodySchema>;

export const OutlookDraftBodySchema = z.object({
  toRecipients: z.array(z.string().email()).min(1),
  subject: z.string().min(1).max(255),
  bodyText: z.string().min(1).max(32_000),
});
export type OutlookDraftBody = z.infer<typeof OutlookDraftBodySchema>;

export const CreateWorktreeBodySchema = z.object({
  branch: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._\-/]*$/)
    .refine((v) => !v.includes("..") && !v.endsWith(".lock"), "Invalid branch name"),
  destPath: z.string().min(1).max(1000).optional(),
  createBranch: z.boolean().default(true),
});
export type CreateWorktreeBody = z.infer<typeof CreateWorktreeBodySchema>;

export const WorktreeVerdictBodySchema = z.object({
  branchName: z.string().min(1).max(200),
  verdict: z.enum(["approved", "changes_requested"]),
  summary: z.string().max(2000).optional(),
});
export type WorktreeVerdictBody = z.infer<typeof WorktreeVerdictBodySchema>;

export const UpdateProjectBodySchema = z.object({
  name: z.string().min(1).max(160).optional(),
  description: z.string().max(4000).optional(),
  hermesKanbanBoard: z.string().max(128).nullable().optional(),
  status: z.enum(["active", "paused", "archived"]).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  gitRepoPath: z.string().max(500).nullable().optional(),
  localWorkspacePath: z.string().max(500).nullable().optional(),
  sharepointSiteId: z.string().max(300).nullable().optional(),
  plannerPlanId: z.string().max(300).nullable().optional(),
  approvalPolicy: z.enum(["strict", "standard", "high_autonomy"]).optional(),
  chiefAgentSlug: z
    .string()
    .regex(/^[a-zA-Z0-9._-]+$/)
    .optional(),
});
export type UpdateProjectBody = z.infer<typeof UpdateProjectBodySchema>;

export const SteerRunBodySchema = z.object({
  profileSlug: z
    .string()
    .min(1)
    .regex(/^[a-zA-Z0-9._-]+$/),
  message: z.string().min(1).max(16_000),
});
export type SteerRunBody = z.infer<typeof SteerRunBodySchema>;

export const StopRunBodySchema = z.object({
  profileSlug: z
    .string()
    .min(1)
    .regex(/^[a-zA-Z0-9._-]+$/),
});
export type StopRunBody = z.infer<typeof StopRunBodySchema>;

export const ClarifyRunBodySchema = z.object({
  profileSlug: z
    .string()
    .min(1)
    .regex(/^[a-zA-Z0-9._-]+$/),
  answer: z.string().min(1).max(16_000),
});
export type ClarifyRunBody = z.infer<typeof ClarifyRunBodySchema>;

// NOTE: profileSlug carries no .default() here (the previous inline schema
// defaulted from service config); the jobs route applies
// `deps.config.defaultChiefOfStaffSlug` when the field is undefined, which
// preserves the exact prior semantics.
export const CreateJobBodySchema = z.object({
  profileSlug: z
    .string()
    .min(1)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .optional(),
  name: z.string().min(1).max(200),
  schedule: z.string().min(1).max(120),
  prompt: z.string().min(1).max(16_000),
});
export type CreateJobBody = z.infer<typeof CreateJobBodySchema>;

/** Partial job update: at least one editable field must be present. */
export const UpdateJobBodySchema = z
  .object({
    profileSlug: z
      .string()
      .min(1)
      .regex(/^[a-zA-Z0-9._-]+$/)
      .optional(),
    name: z.string().min(1).max(200).optional(),
    schedule: z.string().min(1).max(120).optional(),
    prompt: z.string().min(1).max(16_000).optional(),
  })
  .refine((v) => v.name !== undefined || v.schedule !== undefined || v.prompt !== undefined, {
    message: "At least one of name, schedule, or prompt must be provided",
  });
export type UpdateJobBody = z.infer<typeof UpdateJobBodySchema>;

export const RestoreBackupBodySchema = z.object({
  backupFile: z.string().min(1).max(200),
  confirmed: z.boolean(),
});
export type RestoreBackupBody = z.infer<typeof RestoreBackupBodySchema>;

export const UpsertPrincipalBodySchema = z.object({
  entraOid: z.string().min(1),
  displayName: z.string().default(""),
  email: z.string().default(""),
  role: z.enum(["owner", "collaborator", "viewer"]).default("viewer"),
});
export type UpsertPrincipalBody = z.infer<typeof UpsertPrincipalBodySchema>;
