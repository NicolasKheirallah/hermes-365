/**
 * Minimal structured JSON logger (zero dependencies).
 * Output goes to stdout/stderr so launchd/Docker log capture keeps working.
 * Level is controlled by HERMES365_LOG_LEVEL (debug|info|warn|error).
 */
export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

let configuredLevel: LogLevel = "info";

export function initLogLevel(level: LogLevel | undefined): void {
  if (level && level in LEVEL_ORDER) configuredLevel = level;
}

export function logEvent(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  if (LEVEL_ORDER[level] < LEVEL_ORDER[configuredLevel]) return;
  const line = JSON.stringify({ level, event, ts: new Date().toISOString(), ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}
