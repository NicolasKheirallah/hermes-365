export const GUID_RE: RegExp;
export function isGuid(value: unknown): boolean;
export function isPlaceholderValue(value: unknown): boolean;
export function isRealGuid(value: unknown): boolean;
export function parseEnvText(text: string): Map<string, string>;
export function upsertEnvText(text: string, key: string, value: string): string;
export function maskSecret(value: unknown): string;
export function xmlEscape(value: unknown): string;
export function renderLaunchdPlist(
  template: string,
  opts: { nodePath: string; repoRoot: string; homeDir: string }
): string;
export function renderNewsyslogConf(
  template: string,
  opts: { homeDir: string; username: string }
): string;
export function deriveTailscaleDomain(statusJson: unknown): string | null;
export function funnelStatusShowsPort(statusText: unknown, port: number | string): boolean;
export function pickDefaultChiefOfStaff(profileNames: string[]): string | null;
export const ACCESS_AS_USER_SCOPE_ID: string;
export const PREAUTHORIZED_TEAMS_APP_IDS: string[];
export function buildEntraPatchBodies(opts: { domain: string; appId: string }): [Record<string, unknown>, Record<string, unknown>];
export const OPTIONAL_GRAPH_PERMISSIONS: Array<{ resourceAppId: string; id: string; name: string }>;
export function validateWizardConfig(
  env: Map<string, string> | Record<string, string>,
  opts?: { loopback?: boolean }
): { problems: string[]; warnings: string[] };
export function versionAtLeast(a: string, b: string): boolean;
export function shouldColorize(opts?: {
  isTTY?: boolean;
  env?: Record<string, string | undefined>;
}): boolean;
export type PaintKind = "stage" | "ok" | "warn" | "error" | "dim" | "brand";
export function paint(text: string, kind: PaintKind, enabled: boolean): string;
export interface UninstallStep {
  kind: string;
  label: string;
  path?: string;
  taskName?: string;
  unit?: string;
}
export function buildUninstallPlan(opts: {
  platform: string;
  homeDir: string;
  purgeData?: boolean;
}): UninstallStep[];
