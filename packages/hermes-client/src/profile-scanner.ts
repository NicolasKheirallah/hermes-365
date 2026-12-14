import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { parse as parseYaml } from "yaml";
import type { AgentProfile } from "@hermes365/contracts";

/**
 * Files strictly forbidden from ever being read by Hermes 365 profile discovery.
 */
const FORBIDDEN_SECRET_FILES = new Set([".env", "auth.json", "vault", "state.db"]);

export interface DiscoverProfilesOptions {
  hermesHome: string;
  chiefOfStaffSlug?: string;
}

function humanizeSlug(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function safeReadYaml(filePath: string, allowedRoot: string): Record<string, unknown> | null {
  try {
    if (!existsSync(filePath)) return null;
    const realRoot = realpathSync(allowedRoot);
    const realFile = realpathSync(filePath);
    if (!realFile.startsWith(realRoot + sep)) return null;
    const raw = readFileSync(realFile, "utf8");
    const parsed = parseYaml(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Read-only discovery of existing Hermes profiles under <hermesHome>/profiles/*.
 * Strictly never reads .env, auth.json, vault/, or internal databases.
 */
export function discoverHermesProfiles(options: DiscoverProfilesOptions): AgentProfile[] {
  const profilesDir = resolve(options.hermesHome, "profiles");
  if (!existsSync(profilesDir)) {
    return [];
  }

  const chiefSlug = (options.chiefOfStaffSlug ?? "chief-of-staff").trim();
  const entries = readdirSync(profilesDir, { withFileTypes: true });
  const profiles: AgentProfile[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const slug = entry.name;
    if (FORBIDDEN_SECRET_FILES.has(slug) || slug.startsWith(".")) continue;
    if (!/^[a-zA-Z0-9._-]+$/.test(slug)) continue;

    const profileDir = join(profilesDir, slug);
    try {
      const stat = lstatSync(profileDir);
      if (stat.isSymbolicLink()) continue;
    } catch {
      continue;
    }

    const profileYaml = safeReadYaml(join(profileDir, "profile.yaml"), profilesDir);
    const configYaml = safeReadYaml(join(profileDir, "config.yaml"), profilesDir);

    const uiMeta = (profileYaml?.ui_meta as Record<string, unknown> | undefined)?.["hermes-bots"] as
      | Record<string, unknown>
      | undefined;

    const displayName =
      typeof uiMeta?.title === "string" && uiMeta.title.trim()
        ? uiMeta.title.trim()
        : humanizeSlug(slug);

    const description =
      typeof profileYaml?.description === "string" ? profileYaml.description.trim() : "";

    const sectionId =
      typeof uiMeta?.sectionId === "string" && uiMeta.sectionId.trim()
        ? uiMeta.sectionId.trim()
        : null;

    const sectionName =
      typeof uiMeta?.sectionName === "string" && uiMeta.sectionName.trim()
        ? uiMeta.sectionName.trim()
        : null;

    // Only extract non-secret model & provider identifiers from config.yaml
    const modelSection = configYaml?.model as Record<string, unknown> | string | undefined;
    let model: string | null = null;
    let provider: string | null = null;
    if (typeof modelSection === "string") {
      model = modelSection;
    } else if (modelSection && typeof modelSection === "object") {
      if (typeof modelSection.default === "string") model = modelSection.default;
      else if (typeof modelSection.name === "string") model = modelSection.name;
      if (typeof modelSection.provider === "string") provider = modelSection.provider;
    }
    if (!provider && typeof configYaml?.provider === "string") {
      provider = configYaml.provider;
    }

    // List skill directory names only (read-only)
    const skillsDir = join(profileDir, "skills");
    let skills: string[] = [];
    if (existsSync(skillsDir)) {
      try {
        skills = readdirSync(skillsDir, { withFileTypes: true })
          .filter((d) => d.isDirectory() && !d.name.startsWith("."))
          .map((d) => d.name)
          .sort();
      } catch {
        skills = [];
      }
    }

    profiles.push({
      slug,
      displayName,
      description,
      sectionId,
      sectionName,
      model,
      provider,
      skills,
      status: "idle",
      isChiefOfStaff: slug === chiefSlug,
      activeRunCount: 0,
    });
  }

  return profiles.sort((a, b) => {
    if (a.isChiefOfStaff !== b.isChiefOfStaff) return a.isChiefOfStaff ? -1 : 1;
    return a.displayName.localeCompare(b.displayName);
  });
}
