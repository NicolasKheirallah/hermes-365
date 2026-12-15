import { sanitizeForTeams } from "@hermes365/auth";

const ALLOWED_ATTACHMENT_EXTENSIONS = new Set([
  ".md",
  ".txt",
  ".json",
  ".yaml",
  ".yml",
  ".csv",
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".ts",
  ".js",
  ".py",
]);

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export interface AttachmentValidationResult {
  valid: boolean;
  reason?: string;
}

/**
 * Validates inbound Teams file attachments against size caps, path traversal, and extension allowlist.
 */
export function validateTeamsAttachment(params: { fileName: string; sizeBytes: number }): AttachmentValidationResult {
  if (
    !params.fileName ||
    params.fileName.includes("..") ||
    params.fileName.includes("/") ||
    params.fileName.includes("\\")
  ) {
    return { valid: false, reason: "Invalid or unsafe attachment filename." };
  }
  if (params.sizeBytes <= 0 || params.sizeBytes > MAX_ATTACHMENT_BYTES) {
    return { valid: false, reason: "Attachment exceeds 25 MB limit or is empty." };
  }
  const dotIdx = params.fileName.lastIndexOf(".");
  const ext = dotIdx >= 0 ? params.fileName.slice(dotIdx).toLowerCase() : "";
  if (!ALLOWED_ATTACHMENT_EXTENSIONS.has(ext)) {
    return { valid: false, reason: `File extension '${ext}' is not permitted.` };
  }
  return { valid: true };
}

export interface MessageExtensionConversion {
  kind: "task" | "decision";
  title: string;
  body: string;
  sourceMessageId: string;
}

/**
 * Converts a Teams Message Extension payload into a sanitized Hermes Kanban task or Decision record.
 */
export function parseMessageExtensionAction(params: {
  commandId: string;
  messageId: string;
  messageText: string;
  userTitle?: string;
}): MessageExtensionConversion {
  const cleanText = sanitizeForTeams(params.messageText).slice(0, 8000);
  const derivedTitle =
    (params.userTitle && sanitizeForTeams(params.userTitle).trim()) ||
    cleanText.split(/\r?\n/)[0]?.slice(0, 120) ||
    "Teams Message Item";

  const kind = params.commandId === "captureDecisionFromMessage" ? "decision" : "task";
  return {
    kind,
    title: derivedTitle,
    body: cleanText,
    sourceMessageId: params.messageId,
  };
}
