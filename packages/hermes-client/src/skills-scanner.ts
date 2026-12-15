import { existsSync, readdirSync, readFileSync, realpathSync, type Dirent } from "node:fs";
import { join, resolve, sep } from "node:path";
import { parse as parseYaml } from "yaml";

export interface DiscoveredSkill {
  slug: string;
  name: string;
  description: string;
  scope: "global" | "profile";
  category: string | null;
  tags: string[];
}

function parseSkillFrontMatter(raw: string): {
  name?: string;
  description?: string;
  tags?: string[];
} {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!match?.[1]) return {};
  try {
    const parsed = parseYaml(match[1]) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return {};
    const tags = Array.isArray(parsed.tags)
      ? parsed.tags.map(String)
      : Array.isArray((parsed.metadata as Record<string, unknown> | undefined)?.tags)
        ? ((parsed.metadata as Record<string, unknown>).tags as unknown[]).map(String)
        : [];
    return {
      name: typeof parsed.name === "string" ? parsed.name.trim() : undefined,
      description: typeof parsed.description === "string" ? parsed.description.trim() : undefined,
      tags,
    };
  } catch {
    return {};
  }
}

function scanSkillsDirectory(
  rootDir: string,
  scope: "global" | "profile",
  category: string | null = null,
  depth = 0,
): DiscoveredSkill[] {
  if (!existsSync(rootDir) || depth > 2) return [];
  const results: DiscoveredSkill[] = [];
  let entries: Dirent[];
  try {
    entries = readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const dirPath = join(rootDir, entry.name);
    const skillFile = join(dirPath, "SKILL.md");
    if (existsSync(skillFile)) {
      try {
        const realRoot = realpathSync(rootDir);
        const realFile = realpathSync(skillFile);
        if (!realFile.startsWith(realRoot + sep)) continue;
        const raw = readFileSync(realFile, "utf8");
        const fm = parseSkillFrontMatter(raw);
        results.push({
          slug: entry.name,
          name: fm.name || entry.name,
          description: fm.description || "",
          scope,
          category,
          tags: fm.tags ?? [],
        });
      } catch {
        // Skip unreadable skill files
      }
    } else if (depth < 2) {
      results.push(...scanSkillsDirectory(dirPath, scope, entry.name, depth + 1));
    }
  }

  return results;
}

/**
 * Discovers installed Hermes skills from ~/.hermes/skills/ (global) and
 * ~/.hermes/profiles/<slug>/skills/ (profile-specific), strictly read-only.
 */
export function discoverHermesSkills(options: { hermesHome: string; profileSlug?: string }): DiscoveredSkill[] {
  const bySlug = new Map<string, DiscoveredSkill>();

  const realHome = (() => {
    try {
      return realpathSync(options.hermesHome);
    } catch {
      return null;
    }
  })();
  const underHome = (dir: string) => {
    if (!realHome || !existsSync(dir)) return false;
    try {
      return realpathSync(dir).startsWith(realHome + sep);
    } catch {
      return false;
    }
  };
  const globalSkillsDir = resolve(options.hermesHome, "skills");
  for (const skill of underHome(globalSkillsDir) ? scanSkillsDirectory(globalSkillsDir, "global") : []) {
    bySlug.set(skill.slug, skill);
  }

  if (options.profileSlug && /^[a-zA-Z0-9._-]+$/.test(options.profileSlug)) {
    const profileSkillsDir = resolve(options.hermesHome, "profiles", options.profileSlug, "skills");
    for (const skill of underHome(profileSkillsDir) ? scanSkillsDirectory(profileSkillsDir, "profile") : []) {
      bySlug.set(skill.slug, skill);
    }
  }

  return Array.from(bySlug.values()).sort((a, b) => {
    if (a.scope !== b.scope) return a.scope === "profile" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

function findSkillFileInRoot(rootDir: string, targetSlug: string, depth = 0): string | null {
  if (!existsSync(rootDir) || depth > 2) return null;
  let entries: Dirent[];
  try {
    entries = readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const dirPath = join(rootDir, entry.name);
    if (entry.name === targetSlug && existsSync(join(dirPath, "SKILL.md"))) {
      return join(dirPath, "SKILL.md");
    }
    if (depth < 2) {
      const nested = findSkillFileInRoot(dirPath, targetSlug, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

/**
 * Safely reads a single skill's SKILL.md content with realpath boundary enforcement.
 */
export function readHermesSkillContent(options: {
  hermesHome: string;
  slug: string;
  profileSlug?: string;
}): { slug: string; scope: "global" | "profile"; content: string } | null {
  if (!/^[a-zA-Z0-9._-]+$/.test(options.slug)) return null;

  const roots: Array<{ dir: string; scope: "global" | "profile" }> = [];
  if (options.profileSlug && /^[a-zA-Z0-9._-]+$/.test(options.profileSlug)) {
    roots.push({
      dir: resolve(options.hermesHome, "profiles", options.profileSlug, "skills"),
      scope: "profile",
    });
  }
  roots.push({ dir: resolve(options.hermesHome, "skills"), scope: "global" });

  for (const root of roots) {
    if (!existsSync(root.dir)) continue;
    const found = findSkillFileInRoot(root.dir, options.slug);
    if (!found) continue;
    const realRoot = realpathSync(root.dir);
    try {
      if (!realRoot.startsWith(realpathSync(options.hermesHome) + sep)) continue;
    } catch {
      continue;
    }
    const realFile = realpathSync(found);
    if (!realFile.startsWith(realRoot + sep)) continue;
    return {
      slug: options.slug,
      scope: root.scope,
      content: readFileSync(realFile, "utf8"),
    };
  }
  return null;
}
