/**
 * Minimal structured JSON logger (zero dependencies) with a bounded,
 * secret-redacted in-memory ring buffer so owners can inspect recent
 * warnings/errors from Teams Diagnostics without shell access.
 * Output goes to stdout/stderr so launchd/Docker log capture keeps working.
 * Level is controlled by HERMES365_LOG_LEVEL (debug|info|warn|error).
 */
export type LogLevel = "debug" | "info" | "warn" | "error";

export interface RedactedLogEntry {
  ts: string;
  level: LogLevel;
  event: string;
  correlationId?: string;
  fields: Record<string, unknown>;
}

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
const RING_CAPACITY = 200;
const SENSITIVE_KEY_RE =
  /(token|secret|password|authorization|api[_-]?key|cookie|assertion|credential|private[_-]?key)/i;
const BEARER_OR_JWT_RE = /(?:Bearer\s+[A-Za-z0-9._~+/=-]+|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g;

let configuredLevel: LogLevel = "info";
const recentRing: RedactedLogEntry[] = [];

export function initLogLevel(level: LogLevel | undefined): void {
  if (level && level in LEVEL_ORDER) configuredLevel = level;
}

function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[truncated]";
  if (typeof value === "string") {
    const scrubbed = value.replace(BEARER_OR_JWT_RE, "[REDACTED]");
    return scrubbed.length > 500 ? `${scrubbed.slice(0, 500)}…` : scrubbed;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactValue(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function recordInRing(level: LogLevel, event: string, ts: string, fields: Record<string, unknown>): void {
  const redactedFields = redactValue(fields, 0) as Record<string, unknown>;
  const correlationId = typeof fields.correlationId === "string" ? fields.correlationId : undefined;
  const entry: RedactedLogEntry = {
    ts,
    level,
    event,
    ...(correlationId ? { correlationId } : {}),
    fields: redactedFields,
  };
  recentRing.push(entry);
  if (recentRing.length > RING_CAPACITY) {
    recentRing.splice(0, recentRing.length - RING_CAPACITY);
  }
}

export function getRecentLogs(opts?: {
  minLevel?: LogLevel;
  limit?: number;
  correlationId?: string;
}): RedactedLogEntry[] {
  const minOrder = LEVEL_ORDER[opts?.minLevel ?? "info"] ?? LEVEL_ORDER.info;
  const limit = Math.min(RING_CAPACITY, Math.max(1, Math.trunc(opts?.limit ?? 100)));
  const corr = opts?.correlationId?.trim();
  const filtered = recentRing.filter((entry) => {
    if (LEVEL_ORDER[entry.level] < minOrder) return false;
    if (corr && entry.correlationId !== corr) return false;
    return true;
  });
  return filtered.slice(-limit).reverse();
}

export function clearRecentLogs(): void {
  recentRing.length = 0;
}

export function logEvent(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  if (LEVEL_ORDER[level] < LEVEL_ORDER[configuredLevel]) return;
  const ts = new Date().toISOString();
  recordInRing(level, event, ts, fields);
  const line = JSON.stringify({ level, event, ts, ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}
