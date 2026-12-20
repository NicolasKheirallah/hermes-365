import { z } from "zod";
import { ModelOptionsSchema } from "./runs.js";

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

const SafeModelIdSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[a-zA-Z0-9._:/-]+$/);

export const CreateSessionBodySchema = z.object({
  title: z.string().max(200).optional(),
  model: z.string().max(128).optional(),
  /** Explicit session id (gateway POST /api/sessions `id`); generated when absent. */
  id: z
    .string()
    .min(1)
    .max(256)
    .regex(/^[A-Za-z0-9._-]+$/)
    .optional(),
  systemPrompt: z.string().max(64_000).optional(),
  source: z
    .enum(["api_server", "hermes_browser", "cli", "telegram", "discord", "slack", "desktop", "dashboard"])
    .optional(),
  provider: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/)
    .optional(),
  modelOptions: ModelOptionsSchema.optional(),
  requireModelLock: z.boolean().optional(),
});
export type CreateSessionBody = z.infer<typeof CreateSessionBodySchema>;

// Gateway PATCH /api/sessions/{id} accepts exactly
// {title, end_reason, pinned, archived, hidden, unread} (api_server.py).
export const UpdateSessionBodySchema = z
  .object({
    title: z.string().max(200).optional(),
    endReason: z.string().max(200).optional(),
    pinned: z.boolean().optional(),
    archived: z.boolean().optional(),
    hidden: z.boolean().optional(),
    unread: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "At least one session field must be provided",
  });
export type UpdateSessionBody = z.infer<typeof UpdateSessionBodySchema>;

export const ForkSessionBodySchema = z.object({
  id: z
    .string()
    .min(1)
    .max(256)
    .regex(/^[A-Za-z0-9._-]+$/)
    .optional(),
  title: z.string().max(200).optional(),
});
export type ForkSessionBody = z.infer<typeof ForkSessionBodySchema>;

export const SessionModelBodySchema = z.object({
  model: SafeModelIdSchema,
  provider: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/)
    .optional(),
  modelOptions: ModelOptionsSchema.optional(),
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

// `hermes kanban swarm` requires --verifier and --synthesizer (argparse
// required=True in v0.23.1); workers are repeatable PROFILE:TITLE[:SKILL,…]
// cards. Titles/skills must not contain ":" or "," (the wire separators).
const swarmWorkerTitle = z
  .string()
  .min(1)
  .max(200)
  .refine((v) => !/[:,\n]/.test(v), 'worker title must not contain ":" or ","');
export const KanbanSwarmBodySchema = z.object({
  goal: z.string().min(1).max(4000),
  verifier: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  synthesizer: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  workers: z
    .array(
      z.object({
        profile: z
          .string()
          .min(1)
          .max(128)
          .regex(/^[a-zA-Z0-9._-]+$/),
        title: swarmWorkerTitle,
        skills: z
          .array(
            z
              .string()
              .min(1)
              .max(128)
              .regex(/^[a-zA-Z0-9._-]+$/),
          )
          .max(10)
          .optional(),
      }),
    )
    // The Hermes swarm handler requires at least one --worker card
    // (kanban.py exits 2 otherwise), so this is required, not optional.
    .min(1)
    .max(20),
  tenant: z.string().min(1).max(128).optional(),
  priority: z.number().int().min(-1_000_000).max(1_000_000).optional(),
  createdBy: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .optional(),
  idempotencyKey: z.string().min(1).max(128).optional(),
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
  activityType: z
    .enum(["taskCreated", "approvalRequired", "runCompleted", "runFailed", "blockerEscalated", "discussionDecision"])
    .optional(),
  templateParameters: z
    .array(z.object({ name: z.string().min(1).max(64), value: z.string().max(300) }))
    .max(10)
    .optional(),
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
  /** Canonical-authority prompt identity (clarify.request prompt_id + generation). */
  requestId: z.string().min(1).max(256).optional(),
  executionGeneration: z.number().int().min(0).optional(),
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
  // Gateway caps job prompts at 5000 chars (api_server.py _validate_job_prompt);
  // reject here instead of failing upstream after acceptance.
  prompt: z.string().min(1).max(5000),
  /** Gateway job-create optionals (api_server.py POST /api/jobs). */
  deliver: z.string().min(1).max(200).optional(),
  skills: z.array(z.string().min(1).max(128)).max(20).optional(),
  repeat: z.number().int().min(1).max(100_000).optional(),
  paused: z.boolean().optional(),
  pausedReason: z.string().max(500).optional(),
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
    prompt: z.string().min(1).max(5000).optional(),
    deliver: z.string().min(1).max(200).optional(),
    skills: z.array(z.string().min(1).max(128)).max(20).optional(),
    skill: z.string().min(1).max(128).optional(),
    repeat: z.number().int().min(1).max(100_000).optional(),
    enabled: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.name !== undefined ||
      v.schedule !== undefined ||
      v.prompt !== undefined ||
      v.deliver !== undefined ||
      v.skills !== undefined ||
      v.skill !== undefined ||
      v.repeat !== undefined ||
      v.enabled !== undefined,
    {
      message: "At least one editable job field must be provided",
    },
  );
export type UpdateJobBody = z.infer<typeof UpdateJobBodySchema>;

/** Cron notepad write/read body (hermes cron notepad <job> <action> [key] [value]). */
export const CronNotepadBodySchema = z
  .object({
    action: z.enum(["get", "set", "delete", "list"]).default("list"),
    key: z.string().min(1).max(200).optional(),
    value: z.string().max(16_000).optional(),
  })
  .refine((v) => v.action === "list" || (v.key !== undefined && (v.action !== "set" || v.value !== undefined)), {
    message: "notepad get/set/delete require key; set also requires value",
  });
export type CronNotepadBody = z.infer<typeof CronNotepadBodySchema>;

export const CronCancelBodySchema = z.object({
  reason: z.string().max(500).optional(),
});
export type CronCancelBody = z.infer<typeof CronCancelBodySchema>;

export const CronIncidentAckBodySchema = z.object({
  incidentId: z.string().min(1).max(128).optional(),
});
export type CronIncidentAckBody = z.infer<typeof CronIncidentAckBodySchema>;

/** Owner worktree reclaim (hermes worktree prune); dry-run is the default. */
export const WorktreePruneBodySchema = z
  .object({
    dryRun: z.boolean().default(true),
    olderThanDays: z.number().min(0).max(3650).optional(),
    treesOnly: z.boolean().optional(),
    branchesOnly: z.boolean().optional(),
  })
  .refine((v) => !(v.treesOnly && v.branchesOnly), {
    message: "treesOnly and branchesOnly cannot both be set",
  });
export type WorktreePruneBody = z.infer<typeof WorktreePruneBodySchema>;

export const WorktreeRestoreBodySchema = z.object({
  name: z.string().min(1).max(500),
  path: z.string().min(1).max(1000).optional(),
});
export type WorktreeRestoreBody = z.infer<typeof WorktreeRestoreBodySchema>;

/** Explicit Hermes-side project creation (hermes project create). */
export const HermesProjectCreateBodySchema = z.object({
  name: z.string().min(1).max(200),
  slug: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .optional(),
  folders: z.array(z.string().min(1).max(1000)).max(20).optional(),
  primary: z.string().min(1).max(1000).optional(),
  description: z.string().max(1000).optional(),
  icon: z.string().max(64).optional(),
  color: z.string().max(64).optional(),
  board: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .optional(),
  use: z.boolean().optional(),
});
export type HermesProjectCreateBody = z.infer<typeof HermesProjectCreateBodySchema>;

/** Hermes-side project operations (hermes project <verb>) driven from a bound Hermes 365 project. */
export const HermesProjectOpsBodySchema = z.object({
  action: z.enum(["add-folder", "remove-folder", "rename", "set-primary", "archive", "restore", "use", "bind-board"]),
  path: z.string().min(1).max(1000).optional(),
  label: z.string().max(200).optional(),
  primary: z.boolean().optional(),
  name: z.string().min(1).max(200).optional(),
  boardSlug: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .nullable()
    .optional(),
});
export type HermesProjectOpsBody = z.infer<typeof HermesProjectOpsBodySchema>;

export const BindBoardBodySchema = z.object({
  boardSlug: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .nullable(),
});
export type BindBoardBody = z.infer<typeof BindBoardBodySchema>;

/** Approvals dry-run body (hermes approvals test -- <command>). */
export const ApprovalsTestBodySchema = z.object({
  command: z.string().min(1).max(4000),
  envType: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .optional(),
});
export type ApprovalsTestBody = z.infer<typeof ApprovalsTestBodySchema>;

/** Profile creation (hermes profile create; clone modes deliberately excluded). */
export const CreateProfileBodySchema = z.object({
  profileName: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9._-]*$/),
  description: z.string().max(500).optional(),
  noSkills: z.boolean().optional(),
  noAlias: z.boolean().optional(),
});
export type CreateProfileBody = z.infer<typeof CreateProfileBodySchema>;

export const SetProfileDescriptionBodySchema = z.object({
  text: z.string().min(1).max(1000),
});
export type SetProfileDescriptionBody = z.infer<typeof SetProfileDescriptionBodySchema>;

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

// ── Extended Microsoft Graph, Copilot & Work IQ Schemas ─────────────────────

export const M365SearchBodySchema = z.object({
  query: z.string().min(1).max(1000),
  entityTypes: z
    .array(z.enum(["driveItem", "listItem", "site", "message", "chatMessage", "event"]))
    .min(1)
    .max(6)
    .optional(),
  from: z.number().int().min(0).max(1000).optional(),
  size: z.number().int().min(1).max(50).optional(),
});
export type M365SearchBody = z.infer<typeof M365SearchBodySchema>;

export const MailReplyDraftBodySchema = z.object({
  comment: z.string().min(1).max(50_000),
  replyAll: z.boolean().optional(),
});
export type MailReplyDraftBody = z.infer<typeof MailReplyDraftBodySchema>;

export const FindMeetingTimesBodySchema = z.object({
  attendees: z.array(z.string().email()).min(1).max(20),
  durationMinutes: z.number().int().min(15).max(480).optional(),
  startDateTime: z.string().min(1).max(64).optional(),
  endDateTime: z.string().min(1).max(64).optional(),
  maxCandidates: z.number().int().min(1).max(20).optional(),
});
export type FindMeetingTimesBody = z.infer<typeof FindMeetingTimesBodySchema>;

export const GetScheduleBodySchema = z.object({
  schedules: z.array(z.string().email()).min(1).max(20),
  startDateTime: z.string().min(1).max(64),
  endDateTime: z.string().min(1).max(64),
  timeZone: z.string().max(64).optional(),
});
export type GetScheduleBody = z.infer<typeof GetScheduleBodySchema>;

export const CreateCalendarEventBodySchema = z.object({
  subject: z.string().min(1).max(300),
  startDateTime: z.string().min(1).max(64),
  endDateTime: z.string().min(1).max(64),
  timeZone: z.string().max(64).optional(),
  bodyText: z.string().max(50_000).optional(),
  attendees: z.array(z.string().email()).max(50).optional(),
  isOnlineMeeting: z.boolean().optional(),
  location: z.string().max(300).optional(),
  confirmed: z.boolean(),
});
export type CreateCalendarEventBody = z.infer<typeof CreateCalendarEventBodySchema>;

export const UpdatePlannerTaskDetailsBodySchema = z.object({
  description: z.string().max(50_000).optional(),
  checklist: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        title: z.string().min(1).max(256),
        isChecked: z.boolean().optional(),
      }),
    )
    .max(50)
    .optional(),
  references: z
    .array(
      z.object({
        url: z.string().url(),
        alias: z.string().min(1).max(200),
        type: z.string().max(64).optional(),
      }),
    )
    .max(20)
    .optional(),
});
export type UpdatePlannerTaskDetailsBody = z.infer<typeof UpdatePlannerTaskDetailsBodySchema>;

export const CreateTodoTaskBodySchema = z.object({
  title: z.string().min(1).max(300),
  bodyText: z.string().max(20_000).optional(),
  dueDateTime: z.string().max(64).optional(),
  importance: z.enum(["low", "normal", "high"]).optional(),
});
export type CreateTodoTaskBody = z.infer<typeof CreateTodoTaskBodySchema>;

export const PresencesBatchBodySchema = z.object({
  userIds: z.array(z.string().min(1).max(128)).min(1).max(100),
});
export type PresencesBatchBody = z.infer<typeof PresencesBatchBodySchema>;

export const CopilotRetrievalBodySchema = z.object({
  queryString: z.string().min(1).max(2000),
  dataSource: z.enum(["sharePoint", "oneDriveBusiness", "externalItem"]).default("sharePoint"),
  filterExpression: z.string().max(2000).optional(),
  maximumNumberOfResults: z.number().int().min(1).max(25).optional(),
  resourceMetadata: z.array(z.string().max(64)).max(20).optional(),
});
export type CopilotRetrievalBody = z.infer<typeof CopilotRetrievalBodySchema>;

export const CopilotSearchBodySchema = z.object({
  query: z.string().min(1).max(2000),
  pageSize: z.number().int().min(1).max(50).optional(),
  dataSources: z.array(z.enum(["oneDrive", "sharePoint"])).optional(),
});
export type CopilotSearchBody = z.infer<typeof CopilotSearchBodySchema>;

export const CopilotChatBodySchema = z.object({
  message: z.string().min(1).max(16_000),
  additionalContext: z
    .array(z.object({ text: z.string().min(1).max(8000) }))
    .max(10)
    .optional(),
});
export type CopilotChatBody = z.infer<typeof CopilotChatBodySchema>;

export const ExternalItemUpsertBodySchema = z.object({
  itemId: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  title: z.string().min(1).max(300),
  contentText: z.string().min(1).max(100_000),
  url: z.string().url(),
  properties: z.record(z.string(), z.unknown()).optional(),
  confirmed: z.boolean(),
});
export type ExternalItemUpsertBody = z.infer<typeof ExternalItemUpsertBodySchema>;

export const CreateGraphSubscriptionBodySchema = z.object({
  resource: z.string().min(1).max(500),
  changeType: z.string().min(1).max(100).default("created,updated"),
  expirationMinutes: z.number().int().min(15).max(4230).default(60),
  projectId: z.string().max(128).optional(),
});
export type CreateGraphSubscriptionBody = z.infer<typeof CreateGraphSubscriptionBodySchema>;

export const RenewGraphSubscriptionBodySchema = z.object({
  expirationMinutes: z.number().int().min(15).max(4230).default(60),
});
export type RenewGraphSubscriptionBody = z.infer<typeof RenewGraphSubscriptionBodySchema>;

export const ExtractMeetingActionsBodySchema = z.object({
  transcriptId: z.string().min(1).max(256).optional(),
  projectId: z.string().min(1).max(128).optional(),
  profileSlug: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .optional(),
  useAiInsights: z.boolean().default(false),
});
export type ExtractMeetingActionsBody = z.infer<typeof ExtractMeetingActionsBodySchema>;

export const WorkIQAskBodySchema = z.object({
  question: z.string().min(1).max(8000),
  context: z.string().max(16_000).optional(),
});
export type WorkIQAskBody = z.infer<typeof WorkIQAskBodySchema>;

export const WorkIQRetrieveBodySchema = z.object({
  query: z.string().min(1).max(2000),
  maxResults: z.number().int().min(1).max(25).optional(),
  dataSources: z.array(z.string().max(64)).max(10).optional(),
  filter: z.string().max(2000).optional(),
});
export type WorkIQRetrieveBody = z.infer<typeof WorkIQRetrieveBodySchema>;

export const WorkIQChatBodySchema = z.object({
  message: z.string().min(1).max(16_000),
  additionalContext: z
    .array(z.object({ text: z.string().min(1).max(8000), description: z.string().max(200).optional() }))
    .max(10)
    .optional(),
  locationHint: z
    .object({ timeZone: z.string().max(64).optional(), countryOrRegion: z.string().max(16).optional() })
    .optional(),
});
export type WorkIQChatBody = z.infer<typeof WorkIQChatBodySchema>;

export const WorkIQMcpToolBodySchema = z.object({
  tool: z.enum([
    "fetch",
    "fetch_blob",
    "create_entity",
    "update_entity",
    "delete_entity",
    "do_action",
    "call_function",
    "ask",
    "retrieve",
    "list_agents",
    "get_schema",
    "search_paths",
  ]),
  arguments: z.record(z.string(), z.unknown()).default({}),
  confirmed: z.boolean().optional(),
});
export type WorkIQMcpToolBody = z.infer<typeof WorkIQMcpToolBodySchema>;

export const WorkIQA2ADelegateBodySchema = z.object({
  prompt: z.string().min(1).max(16_000),
  agentName: z.string().min(1).max(200).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type WorkIQA2ADelegateBody = z.infer<typeof WorkIQA2ADelegateBodySchema>;
