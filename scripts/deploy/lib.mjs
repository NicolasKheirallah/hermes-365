#!/usr/bin/env node
/**
 * Pure helpers for the interactive Hermes 365 setup wizard (scripts/setup.mjs).
 *
 * Everything in this module is side-effect free and unit-tested
 * (tests/deploy-setup.test.ts): .env parsing/upserting, plist rendering,
 * Tailscale/Entra payload derivation, and configuration validation hints.
 * The wizard itself (interactive prompts, subprocesses, file writes) lives
 * in setup.mjs so this library stays deterministic.
 */

export const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isGuid(value) {
  return typeof value === "string" && GUID_RE.test(value.trim());
}

/**
 * True for template placeholder GUIDs and other "not filled in yet" markers
 * from .env.example (00000000-…, replace-with-…, your-…).
 */
export function isPlaceholderValue(value) {
  if (typeof value !== "string") return true;
  const v = value.trim().toLowerCase();
  if (!v) return true;
  if (/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(v)) return true;
  return (
    v.startsWith("replace-") ||
    v.startsWith("replace_") ||
    v.includes("your-username") ||
    v.includes("your-machine") ||
    v.includes("your-tailnet") ||
    v.includes("your-mac")
  );
}

export function isRealGuid(value) {
  return isGuid(value) && !isPlaceholderValue(value);
}

/** Parse KEY=value lines from dotenv text (last occurrence wins). */
export function parseEnvText(text) {
  const map = new Map();
  for (const rawLine of String(text ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    map.set(m[1], value);
  }
  return map;
}

/**
 * Upsert KEY=value in dotenv text. Replaces the first occurrence in place
 * (preserving surrounding comments/order), drops later duplicates, and
 * appends when the key is absent. Values are written verbatim (no quoting)
 * to match the repo's .env convention; callers pass already-safe values.
 */
export function upsertEnvText(text, key, value) {
  const lines = String(text ?? "").split(/\r?\n/);
  const pattern = new RegExp(`^${key}=`);
  let replaced = false;
  const out = [];
  for (const line of lines) {
    if (pattern.test(line)) {
      if (!replaced) {
        out.push(`${key}=${value}`);
        replaced = true;
      }
      continue; // drop duplicates
    }
    out.push(line);
  }
  if (!replaced) {
    // Avoid a trailing blank line from the split when appending.
    while (out.length > 0 && out[out.length - 1] === "") out.pop();
    out.push(`${key}=${value}`, "");
  }
  return out.join("\n");
}

/** Mask a secret for display: keeps only the last 4 characters. */
export function maskSecret(value) {
  if (typeof value !== "string" || value.length === 0) return "(unset)";
  if (value.length <= 4) return "••••";
  return `••••${value.slice(-4)}`;
}

export function xmlEscape(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/**
 * Render the launchd plist template for this machine/user.
 * Replaces __NODE_PATH__, the repo-root placeholder, and the home-dir
 * placeholder, XML-escaping every substitution. Throws when any known
 * placeholder survives (fail closed instead of installing a broken plist).
 */
export function renderLaunchdPlist(template, { nodePath, repoRoot, homeDir }) {
  const rendered = String(template)
    .replaceAll("__NODE_PATH__", xmlEscape(nodePath))
    .replaceAll("/ABSOLUTE/PATH/TO/hermes365", xmlEscape(repoRoot))
    .replaceAll("/Users/REPLACE_WITH_USER", xmlEscape(homeDir));
  for (const token of ["__NODE_PATH__", "/ABSOLUTE/PATH/TO/hermes365", "REPLACE_WITH_USER"]) {
    if (rendered.includes(token)) {
      throw new Error(`launchd template still contains unexpanded placeholder: ${token}`);
    }
  }
  return rendered;
}

/**
 * Render the macOS newsyslog rotation config for this user.
 * Replaces /Users/REPLACE_WITH_USER and REPLACE_USER; throws on leftover placeholders.
 */
export function renderNewsyslogConf(template, { homeDir, username }) {
  const rendered = String(template)
    .replaceAll("/Users/REPLACE_WITH_USER", String(homeDir))
    .replaceAll("REPLACE_USER", String(username));
  for (const token of ["REPLACE_WITH_USER", "REPLACE_USER"]) {
    if (rendered.includes(token)) {
      throw new Error(`newsyslog template still contains unexpanded placeholder: ${token}`);
    }
  }
  return rendered;
}

/** Extract the stable *.ts.net domain from `tailscale status --json` output. */
export function deriveTailscaleDomain(statusJson) {
  const dnsName = statusJson?.Self?.DNSName;
  if (typeof dnsName !== "string" || !dnsName.trim()) return null;
  const domain = dnsName.trim().replace(/\.$/, "").toLowerCase();
  return domain.includes(".") ? domain : null;
}

/** True when `tailscale funnel status` text shows Funnel serving our port. */
export function funnelStatusShowsPort(statusText, port) {
  const text = String(statusText ?? "");
  if (!text.includes("(Funnel on)")) return false;
  return text.includes(`127.0.0.1:${port}`);
}

/** Default Chief of Staff: `chief-of-staff` profile when present, else first profile. */
export function pickDefaultChiefOfStaff(profileNames) {
  const names = [...profileNames].filter((n) => typeof n === "string" && n.length > 0).sort();
  if (names.includes("chief-of-staff")) return "chief-of-staff";
  return names[0] ?? null;
}

/** Fixed scope id used by docs/SETUP.md since 0.1.0 (must stay in sync). */
export const ACCESS_AS_USER_SCOPE_ID = "a1e7c9b0-54d2-4f88-9c31-7f4e2a1b6d01";

/** Teams Desktop/Mobile, Teams Web, M365 Web: pre-authorized NAA clients. */
export const PREAUTHORIZED_TEAMS_APP_IDS = [
  "1fec8e78-bce4-4aaf-ab1b-5451cc387264",
  "5e3ce6c0-2b1f-4285-8d4b-75ee78787346",
  "4765445b-32c6-49b0-83e6-1d93765276ca",
];

/**
 * The two Graph PATCH bodies from docs/SETUP.md §2.3 (scope first, then
 * preAuthorization, since Graph rejects referencing a brand-new scope id in the
 * same request). Pure data so tests can pin parity with the docs.
 */
export function buildEntraPatchBodies({ domain, appId }) {
  const redirectUris = [
    `https://${domain}/app/`,
    "http://localhost:5173/app/",
    "http://127.0.0.1:3978/app/",
    "http://localhost:3978/app/",
    `brk-multihub://${domain}`,
  ];
  const patch1 = {
    identifierUris: [`api://${domain}/${appId}`],
    spa: { redirectUris },
    api: {
      requestedAccessTokenVersion: 2,
      oauth2PermissionScopes: [
        {
          id: ACCESS_AS_USER_SCOPE_ID,
          adminConsentDescription: "Allow Hermes 365 Teams client to access your local integration service.",
          adminConsentDisplayName: "Access Hermes 365 as user",
          isEnabled: true,
          type: "User",
          userConsentDescription: "Allow Hermes 365 to act on your behalf.",
          userConsentDisplayName: "Access Hermes 365",
          value: "access_as_user",
        },
      ],
    },
  };
  const patch2 = {
    api: {
      preAuthorizedApplications: PREAUTHORIZED_TEAMS_APP_IDS.map((id) => ({
        appId: id,
        delegatedPermissionIds: [ACCESS_AS_USER_SCOPE_ID],
      })),
    },
  };
  return [patch1, patch2];
}

/** Delegated Graph permissions offered during setup (least-privilege set). */
export const OPTIONAL_GRAPH_PERMISSIONS = [
  { resourceAppId: "00000003-0000-0000-c000-000000000000", id: "e1fe6dd8-ba31-4d61-89e7-88639da4683d", name: "User.Read" },
  { resourceAppId: "00000003-0000-0000-c000-000000000000", id: "1942da1a-68c1-4e00-82b5-3f3c703e0f6f", name: "Calendars.Read" },
  { resourceAppId: "00000003-0000-0000-c000-000000000000", id: "ac235e09-1980-40b3-a2f8-9da7e0b8e05b", name: "Mail.ReadWrite" },
  { resourceAppId: "00000003-0000-0000-c000-000000000000", id: "b6a981db-9a64-4e6d-96c9-2d3a6faf1b58", name: "Tasks.ReadWrite" },
  { resourceAppId: "00000003-0000-0000-c000-000000000000", id: "0b0b1845-09fb-47ac-bb07-33800378f5fb", name: "Sites.Selected" },
];

/**
 * Validate the wizard's collected config with the same essential rules as
 * services/integration/src/config.ts. Returns problems the user can act on;
 * secrets are never included (key names only).
 *
 * Loopback mode intentionally writes placeholder GUIDs (the service only
 * requires non-empty strings there and makes no Azure calls), so placeholder
 * Entra problems downgrade to warnings in that mode.
 */
export function validateWizardConfig(env, { loopback = false } = {}) {
  const get = (k) => (typeof env?.get === "function" ? env.get(k) : env?.[k]) ?? "";
  const problems = [];
  const warnings = [];
  const report = (msg, { entraIdentity = false } = {}) => {
    if (loopback && entraIdentity) warnings.push(`${msg} (loopback placeholder; fine locally, replace for Teams)`);
    else problems.push(msg);
  };
  const need = (key, { guid = false, min = 0 } = {}) => {
    const v = String(get(key) ?? "").trim();
    if (!v || isPlaceholderValue(v)) {
      report(`${key} is missing or still a placeholder`, { entraIdentity: true });
      return;
    }
    if (guid && !isGuid(v)) report(`${key} must be a GUID (got "${v}")`, { entraIdentity: true });
    if (v.length < min) problems.push(`${key} must be at least ${min} characters`);
  };
  need("HERMES_API_SERVER_KEY", { min: 16 });
  need("ENTRA_TENANT_ID", { guid: true });
  need("ENTRA_CLIENT_ID", { guid: true });
  need("ALLOWED_TENANT_ID", { guid: true });
  const oids = String(get("ALLOWED_USER_OIDS") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (oids.length === 0 || oids.some((o) => isPlaceholderValue(o))) {
    report("ALLOWED_USER_OIDS must include at least one real Entra Object ID", { entraIdentity: true });
  } else if (oids.some((o) => !isGuid(o))) {
    warnings.push("ALLOWED_USER_OIDS contains a value that is not a GUID");
  }
  const tunnel = String(get("TUNNEL_PROVIDER") ?? "tailscale").trim();
  if (tunnel !== "none") {
    need("BOT_APP_ID", { guid: true });
    if (!String(get("BOT_APP_PASSWORD") ?? "").trim()) {
      problems.push("BOT_APP_PASSWORD is required when TUNNEL_PROVIDER is not none");
    }
    const pub = String(get("HERMES365_PUBLIC_BASE_URL") ?? "").trim();
    if (!pub || isPlaceholderValue(pub)) problems.push("HERMES365_PUBLIC_BASE_URL is missing or still a placeholder");
    else if (!pub.startsWith("https://")) warnings.push("HERMES365_PUBLIC_BASE_URL should be https://… behind a tunnel");
  }
  return { problems, warnings };
}

/**
 * Uninstall plan for the wizard's --uninstall flow: pure data describing
 * what would be stopped/removed/kept per platform. Execution lives in
 * setup.mjs; this keeps the plan unit-testable and dry-runnable.
 * Data (~/.hermes365: database, backups, tokens) is KEPT unless purgeData.
 * Hermes itself (~/.hermes) is never touched.
 */
export function buildUninstallPlan({ platform, homeDir, purgeData = false }) {
  const steps = [];
  if (platform === "darwin") {
    steps.push({ kind: "launchd-bootout", label: "Unload launchd service com.hermes365.integration" });
    steps.push({
      kind: "remove-file",
      label: "Remove launchd plist",
      path: `${homeDir}/Library/LaunchAgents/com.hermes365.integration.plist`,
    });
  } else if (platform === "win32") {
    steps.push({ kind: "windows-task-remove", label: "Remove Scheduled Task Hermes365Integration", taskName: "Hermes365Integration" });
  } else {
    steps.push({ kind: "systemd-disable", label: "Disable + stop systemd --user service hermes365", unit: "hermes365.service" });
    steps.push({
      kind: "remove-file",
      label: "Remove systemd unit",
      path: `${homeDir}/.config/systemd/user/hermes365.service`,
    });
  }
  steps.push({ kind: "tailscale-funnel-off", label: "Turn off Tailscale Funnel for this machine (if the CLI is present)" });
  const dataDir = `${homeDir}/.hermes365`;
  if (purgeData) {
    steps.push({ kind: "remove-data", label: "Delete Hermes 365 data directory (database, backups, tokens)", path: dataDir });
  } else {
    steps.push({ kind: "keep-data", label: `Keep data directory at ${dataDir} (pass --purge-data to delete it too)`, path: dataDir });
  }
  steps.push({ kind: "keep-hermes", label: "Leave ~/.hermes (Hermes Agent, profiles, gateway) completely untouched" });
  return steps;
}

/**
 * TTY colour gating for the CLI wizard (NO_COLOR convention + FORCE_COLOR
 * override). Piped output (tests, CI, the setup UI's captured stream) stays
 * plain; interactive terminals get colour.
 */
export function shouldColorize({ isTTY = false, env = {} } = {}) {
  if (env.NO_COLOR !== undefined) return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== "0") return true;
  if (!isTTY) return false;
  if (env.TERM === "dumb") return false;
  return true;
}

const ANSI_KINDS = {
  stage: "34;1",
  ok: "32",
  warn: "33",
  error: "31;1",
  dim: "90",
  brand: "36;1",
};

/** Wrap text in an ANSI colour when enabled; identity when not / unknown kind. */
export function paint(text, kind, enabled) {
  const code = ANSI_KINDS[kind];
  if (!enabled || !code) return String(text);
  return `\x1b[${code}m${text}\x1b[0m`;
}

/** Compare dotted versions ("22.13.0"): true when a >= b. Non-numeric → false. */
export function versionAtLeast(a, b) {
  const pa = String(a).split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  }
  return true;
}
