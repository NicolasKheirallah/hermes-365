import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { sanitizeForTeams } from "@hermes365/auth";
import type { AgentProfile } from "@hermes365/contracts";
import type { ProactiveSender, TeamsActivity } from "./bot-handler.js";
import { validateTeamsAttachment } from "./message-extensions.js";

/**
 * Message-preamble helpers extracted from TeamsBotHandler.handleActivity:
 * skill-invocation rewriting, attachment quarantine notes, and thread-reply
 * context notes. Each is a pure-ish seam (network/fs only through the
 * injected proactive sender + quarantine dir) so the handler's routing core
 * stays readable. Behavior is identical to the former inline blocks.
 */

export interface RoutingResult {
  profileSlug: string;
  cleanedPrompt: string;
  explicitlyTargeted: boolean;
}

/**
 * Strips Teams `<at>BotName</at>` tags and resolves explicit agent targeting
 * (`@slug ...` or `/agent slug ...`), falling back to conversation default or Chief of Staff.
 */
export function parseAgentRouting(params: {
  rawText: string;
  availableProfiles: AgentProfile[];
  defaultProfileSlug: string;
}): RoutingResult {
  const stripped = params.rawText.replace(/<at>[^<]*<\/at>/gi, "").trim();
  const slugSet = new Set(params.availableProfiles.map((p) => p.slug));

  const slashMatch = /^\/agent\s+([a-zA-Z0-9._-]+)\s+([\s\S]+)$/.exec(stripped);
  if (slashMatch?.[1] && slashMatch[2] && slugSet.has(slashMatch[1])) {
    return {
      profileSlug: slashMatch[1],
      cleanedPrompt: slashMatch[2].trim(),
      explicitlyTargeted: true,
    };
  }

  const atMatch = /^@([a-zA-Z0-9._-]+)\s+([\s\S]+)$/.exec(stripped);
  if (atMatch?.[1] && atMatch[2] && slugSet.has(atMatch[1])) {
    return {
      profileSlug: atMatch[1],
      cleanedPrompt: atMatch[2].trim(),
      explicitlyTargeted: true,
    };
  }

  return {
    profileSlug: params.defaultProfileSlug,
    cleanedPrompt: stripped,
    explicitlyTargeted: false,
  };
}

/**
 * /<skill-slug> <prompt>: rewrite to an explicit skill invocation when the
 * routed profile actually has that skill installed.
 */
export function rewriteSkillPrompt(
  cleanedPrompt: string,
  routedProfile: Pick<AgentProfile, "skills"> | undefined,
): string {
  const skillMatch = /^\/([a-zA-Z0-9._-]+)\s+([\s\S]+)$/.exec(cleanedPrompt.trim());
  if (skillMatch?.[1] && skillMatch[2] && routedProfile?.skills?.includes(skillMatch[1])) {
    return `Invoke the "/${skillMatch[1]}" skill for this request: ${skillMatch[2]}`;
  }
  return cleanedPrompt;
}

export interface AttachmentNotesDeps {
  proactiveSender: ProactiveSender;
  attachmentQuarantineDir?: string;
}

/**
 * Downloads up to 5 message attachments (allowlisted extensions only) into
 * the quarantine dir and returns one prompt note per attachment: saved,
 * rejected (extension/size), or inaccessible. Never throws into dispatch.
 */
export async function collectAttachmentNotes(
  deps: AttachmentNotesDeps,
  params: {
    attachments: TeamsActivity["attachments"];
    serviceUrl: string;
    projectId: string | null;
  },
): Promise<string[]> {
  // Downloads run concurrently (bounded by the 5-attachment slice): this is
  // pre-ack ingress work, and sequential 15s fetches could exceed the Bot
  // Framework response window, get the activity retried, and then dropped by
  // dedupe. Promise.all preserves attachment order in the notes.
  const selected = (params.attachments ?? [])
    .filter((a) => a.contentType !== "text/html" && (a.name || a.contentUrl))
    .slice(0, 5);
  return Promise.all(
    selected.map(async (att) => {
      const safeName = sanitizeForTeams(att.name ?? "unnamed").slice(0, 200) || "unnamed";
      let note: string | null = null;
      const extCheck = validateTeamsAttachment({ fileName: basename(safeName), sizeBytes: 1 });
      if (!extCheck.valid) {
        note = `[Attachment rejected: ${safeName} (${extCheck.reason ?? "invalid"})]`;
      } else if (att.contentUrl && deps.proactiveSender.fetchAttachmentContent && deps.attachmentQuarantineDir) {
        try {
          const buf = await deps.proactiveSender.fetchAttachmentContent({
            serviceUrl: params.serviceUrl,
            contentUrl: att.contentUrl,
          });
          if (buf) {
            const sizeCheck = validateTeamsAttachment({ fileName: basename(safeName), sizeBytes: buf.byteLength });
            if (!sizeCheck.valid) {
              note = `[Attachment rejected: ${safeName} (${sizeCheck.reason ?? "invalid"})]`;
            } else {
              const dir = resolve(deps.attachmentQuarantineDir, params.projectId ?? "org");
              mkdirSync(dir, { recursive: true });
              const dest = join(dir, `${randomUUID()}${extname(safeName).toLowerCase()}`);
              writeFileSync(dest, buf, { mode: 0o600 });
              note = `[Attachment saved to quarantine: ${dest} (${att.contentType ?? "unknown"}, ${buf.byteLength} bytes)]`;
            }
          }
        } catch {
          note = null;
        }
      }
      return (
        note ??
        `[Attachment: ${safeName} (${att.contentType ?? "unknown"}); content could not be downloaded, so tell the user it was not accessible]`
      );
    }),
  );
}

/** Thread-reply context note: quotes the parent message when fetchable. */
export async function fetchThreadNote(
  proactiveSender: ProactiveSender,
  params: {
    replyToId?: string;
    conversationId: string;
    serviceUrl: string;
  },
): Promise<string> {
  if (!params.replyToId) return "";
  const parentText = proactiveSender.getActivityText
    ? await proactiveSender
        .getActivityText({
          conversationId: params.conversationId,
          serviceUrl: params.serviceUrl,
          activityId: params.replyToId,
        })
        .catch(() => null)
    : null;
  return parentText
    ? `[Replying to a prior message in this thread:\n${sanitizeForTeams(parentText).slice(0, 8000)}]`
    : "[Replying to a prior message in this thread; its content could not be fetched.]";
}
