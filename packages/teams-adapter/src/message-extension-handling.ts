import { sanitizeForTeams } from "@hermes365/auth";
import type { Hermes365Store } from "@hermes365/persistence";
import type { BotActivityResponse } from "./bot-handler.js";
import { parseMessageExtensionAction } from "./message-extensions.js";

/**
 * Teams Message Extension handling extracted from TeamsBotHandler: the
 * composeExtension/fetchTask Task Module form, and the invoke actions that
 * convert a message into a Kanban task or a recorded project decision.
 * Pure collaborator: side effects flow through the injected deps.
 */
export interface MessageExtensionDeps {
  store: Hermes365Store;
  hasCollaboratorRole: (oid: string) => boolean;
  onCreateKanbanTask?: (params: { boardSlug: string; title: string; body?: string }) => Promise<void>;
}

type CardBody = Array<Record<string, unknown>>;

/**
 * Strips HTML markup from a Teams message body for plain-text form fields:
 * messagePayload bodies are HTML, which previously previewed as raw tags in
 * the Task Module inputs. Entities decode after tag stripping so escaped
 * markup stays literal text.
 */
function stripMarkup(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

/** Wraps Adaptive Card body blocks in a Task Module "continue" response. */
function continueTaskModule(title: string, body: CardBody, actions?: CardBody): BotActivityResponse {
  return {
    status: 200,
    body: {
      task: {
        type: "continue",
        value: {
          title,
          card: {
            contentType: "application/vnd.microsoft.card.adaptive",
            content: {
              type: "AdaptiveCard",
              $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
              version: "1.5",
              body,
              ...(actions ? { actions } : {}),
            },
          },
        },
      },
    },
  };
}

/**
 * composeExtension/fetchTask: returns the interactive Task Module form
 * (title + details inputs pre-filled from the selected message preview).
 */
export function handleMessageExtensionFetchTask(value: Record<string, unknown> | undefined): BotActivityResponse {
  const commandId = String(value?.commandId ?? "createTaskFromMessage");
  const msgPayload = (value?.messagePayload ?? {}) as Record<string, unknown>;
  const bodyObj = (msgPayload.body ?? {}) as Record<string, unknown>;
  const preview = sanitizeForTeams(stripMarkup(String(bodyObj.content ?? ""))).slice(0, 500);
  const isDecision = commandId === "captureDecisionFromMessage";
  return continueTaskModule(
    isDecision ? "Record Project Decision" : "Create Hermes Kanban Task",
    [
      { type: "TextBlock", text: isDecision ? "Decision Title" : "Task Title", weight: "Bolder" },
      { type: "Input.Text", id: "title", value: preview.split(/\r?\n/)[0]?.slice(0, 120) ?? "" },
      { type: "TextBlock", text: isDecision ? "Rationale" : "Details", weight: "Bolder" },
      { type: "Input.Text", id: "details", isMultiline: true, value: preview },
    ],
    [{ type: "Action.Submit", title: isDecision ? "Save Decision" : "Create Task", style: "positive" }],
  );
}

/**
 * Message Extension invoke actions (createTaskFromMessage /
 * captureDecisionFromMessage): converts the submitted message+form into a
 * Kanban task on the channel-bound project's board, or records a project
 * decision. Collaborator-gated and audited; failures surface in the Task
 * Module instead of dropping silently.
 */
export async function handleMessageExtensionAction(
  deps: MessageExtensionDeps,
  params: {
    value: Record<string, unknown>;
    activityId?: string;
    text?: string;
    channelId: string | null;
    actorOid: string;
    tenantId: string;
    correlationId: string;
  },
): Promise<BotActivityResponse> {
  const { actorOid, tenantId, correlationId } = params;
  const value = params.value;
  const commandId = String(value.commandId);
  const messagePayload = (value.messagePayload ?? {}) as Record<string, unknown>;
  const bodyObj = (messagePayload.body ?? {}) as Record<string, unknown>;
  const dataObj = (value.data ?? {}) as Record<string, unknown>;
  const converted = parseMessageExtensionAction({
    commandId,
    messageId: String(messagePayload.id ?? params.activityId ?? correlationId),
    messageText: String(
      dataObj.details ??
        (typeof bodyObj.content === "string" ? stripMarkup(bodyObj.content) : undefined) ??
        params.text ??
        "",
    ),
    userTitle:
      typeof dataObj.title === "string" ? dataObj.title : typeof value.title === "string" ? value.title : undefined,
  });

  const boundProject = params.channelId ? deps.store.getProjectByTeamsChannel(params.channelId) : null;

  if (!deps.hasCollaboratorRole(actorOid)) {
    deps.store.appendAuditEvent({
      correlationId,
      actorOid: actorOid,
      tenantId: tenantId,
      action: "message_extension.convert",
      target: converted.kind,
      outcome: "denied",
      metadata: { reason: "insufficient_role" },
    });
    return continueTaskModule("Action needed", [
      {
        type: "TextBlock",
        text: "Collaborator role required to create tasks or decisions from message extensions.",
        wrap: true,
      },
    ]);
  }

  if (converted.kind === "decision" && boundProject) {
    const recorded = deps.store.recordDecision({
      projectId: boundProject.id,
      title: converted.title,
      rationale: converted.body,
      recordedByOid: actorOid,
    });
    deps.store.appendAuditEvent({
      correlationId,
      actorOid: actorOid,
      tenantId: tenantId,
      projectId: boundProject.id,
      action: "message_extension.decision_recorded",
      target: recorded.id,
      outcome: "allowed",
    });
    return continueTaskModule("Decision recorded", [
      {
        type: "TextBlock",
        text: `Saved “${sanitizeForTeams(recorded.title)}” to the project decision log.`,
        wrap: true,
      },
    ]);
  }

  if (converted.kind === "task" && deps.onCreateKanbanTask) {
    if (!boundProject?.hermesKanbanBoard) {
      // Never create the task on some other project's default board.
      return continueTaskModule("Action needed", [
        {
          type: "TextBlock",
          text: "No Kanban board is bound to this channel's project yet. Bind one in the Hermes 365 project settings, then try again.",
          wrap: true,
        },
      ]);
    }
    try {
      await deps.onCreateKanbanTask({
        boardSlug: boundProject.hermesKanbanBoard,
        title: converted.title,
        body: converted.body,
      });
    } catch (err) {
      return continueTaskModule("Could not create task", [
        {
          type: "TextBlock",
          text: `Kanban task creation failed: ${sanitizeForTeams(err instanceof Error ? err.message : String(err))}`,
          wrap: true,
        },
      ]);
    }
    deps.store.appendAuditEvent({
      correlationId,
      actorOid: actorOid,
      tenantId: tenantId,
      projectId: boundProject?.id ?? null,
      action: "message_extension.task_created",
      target: converted.title,
      outcome: "allowed",
    });
    return continueTaskModule("Task created", [
      {
        type: "TextBlock",
        text: `Created Kanban task “${sanitizeForTeams(converted.title)}”.`,
        wrap: true,
      },
    ]);
  }

  // Never silently drop: surface an error in the Task Module that the user can act on.
  const meError =
    converted.kind === "decision"
      ? "No Hermes 365 project is bound to this channel. Open the Hermes 365 tab in this channel, bind it to a project, then try again."
      : "Kanban task creation is not configured on this deployment.";
  return continueTaskModule("Action needed", [{ type: "TextBlock", text: meError, wrap: true }]);
}
