import { wrapUntrustedExternalContent } from "@hermes365/auth";
import type { AgentProfile } from "@hermes365/contracts";
import type { Hermes365Store } from "@hermes365/persistence";
import type { BotActivityResponse, ProactiveSender, TeamsActivity } from "./bot-handler.js";
import {
  collectAttachmentNotes,
  fetchThreadNote,
  parseAgentRouting,
  rewriteSkillPrompt,
  type RoutingResult,
} from "./message-preamble.js";
import { handleSlashCommand, type SlashCommandsDeps } from "./slash-commands.js";

/**
 * Message ingress extracted from TeamsBotHandler.handleActivity: activity
 * shape guards → channel binding → agent routing → slash commands → skill
 * rewrite → busy/role gates → conversation mapping → attachment/thread
 * notes → prompt framing → allowed audit. Returns either a final response
 * (guard/command outcomes) or the dispatch inputs; the handler owns the
 * 202 acknowledgement and the async run dispatch. Behavior is identical to
 * the former inline segment, including gate/audit ordering.
 */
export interface MessageIngressDeps {
  store: Hermes365Store;
  proactiveSender: ProactiveSender;
  getProfiles: () => AgentProfile[];
  defaultChiefOfStaffSlug: string;
  maxConcurrentRuns?: number;
  attachmentQuarantineDir?: string;
  hasCollaboratorRole: (oid: string) => boolean;
  slashDeps: SlashCommandsDeps;
}

export type MessageIngressResult =
  | { kind: "respond"; response: BotActivityResponse }
  | {
      kind: "dispatch";
      profile: Pick<AgentProfile, "slug" | "displayName" | "sectionName" | "model">;
      framedPrompt: string;
      sessionKey: string;
      projectId: string | null;
      conversationId: string;
      serviceUrl: string;
      profileSlug: string;
    };

export async function prepareMessageDispatch(
  deps: MessageIngressDeps,
  params: {
    activity: TeamsActivity;
    actorOid: string;
    tenantId: string;
    correlationId: string;
  },
): Promise<MessageIngressResult> {
  const { activity, actorOid, tenantId, correlationId } = params;
  const respond = (response: BotActivityResponse): MessageIngressResult => ({ kind: "respond", response });

  if (activity.type !== "message") {
    return respond({ status: 200, body: { status: "ignored_activity_type", type: activity.type } });
  }

  const conversationId = activity.conversation?.id;
  const serviceUrl = activity.serviceUrl;
  if (!conversationId || !serviceUrl) {
    return respond({ status: 400, body: { error: "Missing conversation.id or serviceUrl" } });
  }

  const channelId = activity.channelData?.channel?.id ?? null;
  const boundProject = channelId ? deps.store.getProjectByTeamsChannel(channelId) : null;

  const existingMapping = deps.store.getConversationMapping(conversationId);
  const profiles = deps.getProfiles();
  const defaultSlug =
    boundProject?.chiefAgentSlug ?? existingMapping?.activeProfileSlug ?? deps.defaultChiefOfStaffSlug;

  const routing: RoutingResult = parseAgentRouting({
    rawText: activity.text ?? "",
    availableProfiles: profiles,
    defaultProfileSlug: defaultSlug,
  });

  if (!routing.cleanedPrompt) {
    return respond({ status: 200, body: { status: "empty_prompt_ignored" } });
  }

  // Built-in slash commands (/status, /approvals, /projects, /pause,
  // /resume, /skills, /agent, /help, /propose-project) are handled by the
  // extracted slash-commands collaborator; null means routing continues.
  const slashResponse = await handleSlashCommand(deps.slashDeps, {
    cleanedPrompt: routing.cleanedPrompt,
    routedProfileSlug: routing.profileSlug,
    profiles,
    conversationId,
    serviceUrl,
    actorOid,
    tenantId,
    correlationId,
  });
  if (slashResponse) return respond(slashResponse);

  // /<skill-slug> <prompt> rewrite lives in message-preamble.ts.
  const effectivePrompt = rewriteSkillPrompt(
    routing.cleanedPrompt,
    profiles.find((p) => p.slug === routing.profileSlug),
  );

  if (deps.maxConcurrentRuns !== undefined && deps.store.listActiveRuns().length >= deps.maxConcurrentRuns) {
    await deps.proactiveSender.send({
      conversationId,
      serviceUrl,
      text: "All agent slots are busy right now (concurrency limit reached). Please retry in a moment.",
    });
    return respond({ status: 200, body: { status: "busy" } });
  }

  if (!deps.hasCollaboratorRole(actorOid)) {
    deps.store.appendAuditEvent({
      correlationId,
      actorOid: actorOid,
      tenantId: tenantId,
      projectId: boundProject?.id ?? null,
      action: "teams.message.dispatch",
      target: routing.profileSlug,
      outcome: "denied",
      metadata: { conversationId, reason: "insufficient_role" },
    });
    await deps.proactiveSender.send({
      conversationId,
      serviceUrl,
      text: "Collaborator role required to run agents. Ask the workspace owner to upgrade your principal role.",
    });
    return respond({ status: 200, body: { status: "forbidden_role" } });
  }

  const sessionKey = existingMapping?.hermesSessionKey ?? `h365:${boundProject?.id ?? "org"}:${conversationId}`;

  deps.store.upsertConversationMapping({
    conversationId,
    channelId,
    tenantId: tenantId,
    serviceUrl,
    conversationRefJson: JSON.stringify({
      conversationId,
      serviceUrl,
      channelId,
      tenantId,
    }),
    hermesSessionKey: sessionKey,
    activeProfileSlug: routing.profileSlug,
    projectId: boundProject?.id ?? null,
  });

  // Attachment quarantine + thread-reply notes live in message-preamble.ts.
  // Both are pre-ack network fetches. Run them concurrently so their
  // timeouts overlap instead of stacking toward the Bot Framework window.
  const [attachmentNotes, threadNote] = await Promise.all([
    collectAttachmentNotes(
      {
        proactiveSender: deps.proactiveSender,
        attachmentQuarantineDir: deps.attachmentQuarantineDir,
      },
      { attachments: activity.attachments, serviceUrl, projectId: boundProject?.id ?? null },
    ),
    fetchThreadNote(deps.proactiveSender, {
      replyToId: activity.replyToId,
      conversationId,
      serviceUrl,
    }),
  ]);

  const combinedPrompt = [threadNote, effectivePrompt, ...attachmentNotes].filter(Boolean).join("\n\n");

  const framedPrompt = wrapUntrustedExternalContent(`teams:${channelId ?? conversationId}`, combinedPrompt);

  deps.store.appendAuditEvent({
    correlationId,
    actorOid: actorOid,
    tenantId: tenantId,
    projectId: boundProject?.id ?? null,
    action: "teams.message.dispatch",
    target: routing.profileSlug,
    outcome: "allowed",
    metadata: { conversationId, explicitlyTargeted: routing.explicitlyTargeted },
  });

  const profile = profiles.find((p) => p.slug === routing.profileSlug) ?? {
    slug: routing.profileSlug,
    displayName: routing.profileSlug,
    sectionName: null,
    model: null,
  };

  return {
    kind: "dispatch",
    profile,
    framedPrompt,
    sessionKey,
    projectId: boundProject?.id ?? null,
    conversationId,
    serviceUrl,
    profileSlug: routing.profileSlug,
  };
}
