import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  type Dirent,
} from "node:fs";
import { basename, extname, join, resolve, sep } from "node:path";

export interface MemoryFileDto {
  name: string;
  scope: "profile" | "global";
  sizeBytes: number;
  updatedAt: string;
  content: string;
}

export interface ArtifactSummaryDto {
  id: string;
  name: string;
  scope: "profile" | "global";
  profileSlug: string | null;
  extension: string;
  sizeBytes: number;
  updatedAt: string;
  previewable: boolean;
}

const ALLOWED_MEMORY_FILES = new Set(["MEMORY.md", "USER.md"]);
const PREVIEWABLE_EXTENSIONS = new Set([
  ".md",
  ".txt",
  ".json",
  ".yaml",
  ".yml",
  ".csv",
  ".log",
  ".ts",
  ".js",
  ".py",
  ".html",
  ".css",
]);
/**
 * Basenames that must never be read/exposed (.env*, auth.json, secret/token/
 * credential/key material). Shared with the integration service's file guards
 * so the Kanban attachment/board-transfer paths enforce the same denylist the
 * profile/memory scanners rely on.
 */
export const SECRET_FILENAME_RE = /(^\.env$|^\.env\.|^auth\.json$|secret|token|credential|key\.pem|\.p12$)/i;

function safeSlug(slug: string): boolean {
  return /^[a-zA-Z0-9._-]+$/.test(slug);
}

/**
 * Reads safe Hermes memory files (MEMORY.md, USER.md) for a profile and global ~/.hermes/memories/.
 * Never accesses .env, auth.json, or vault/.
 */
export function readHermesMemories(options: { hermesHome: string; profileSlug: string }): MemoryFileDto[] {
  if (!safeSlug(options.profileSlug)) return [];
  const results: MemoryFileDto[] = [];

  const roots: Array<{ dir: string; scope: "profile" | "global" }> = [
    { dir: resolve(options.hermesHome, "profiles", options.profileSlug, "memories"), scope: "profile" },
    { dir: resolve(options.hermesHome, "memories"), scope: "global" },
  ];

  const realHome = (() => {
    try {
      return realpathSync(options.hermesHome);
    } catch {
      return null;
    }
  })();
  for (const root of roots) {
    if (!existsSync(root.dir)) continue;
    const realRoot = realpathSync(root.dir);
    if (!realHome || !realRoot.startsWith(realHome + sep)) continue;
    for (const fileName of ALLOWED_MEMORY_FILES) {
      const candidate = join(root.dir, fileName);
      if (!existsSync(candidate)) continue;
      const realFile = realpathSync(candidate);
      if (!realFile.startsWith(realRoot + sep)) continue;
      try {
        const stat = statSync(realFile);
        const content = readFileSync(realFile, "utf8");
        results.push({
          name: fileName,
          scope: root.scope,
          sizeBytes: stat.size,
          updatedAt: stat.mtime.toISOString(),
          content,
        });
      } catch {
        // Skip unreadable memory file
      }
    }
  }

  return results;
}

/**
 * Safely writes MEMORY.md or USER.md inside a profile's memories/ directory.
 */
export function writeHermesMemory(options: {
  hermesHome: string;
  profileSlug: string;
  fileName: string;
  content: string;
}): MemoryFileDto | null {
  if (!safeSlug(options.profileSlug) || !ALLOWED_MEMORY_FILES.has(options.fileName)) {
    return null;
  }
  const profileDir = resolve(options.hermesHome, "profiles", options.profileSlug);
  if (!existsSync(profileDir)) return null;

  const memDir = resolve(profileDir, "memories");
  mkdirSync(memDir, { recursive: true });
  const realMemDir = realpathSync(memDir);
  // A symlinked memories/ directory must not silently redirect writes outside the profile.
  if (!realMemDir.startsWith(realpathSync(profileDir) + sep)) return null;
  const target = resolve(realMemDir, options.fileName);
  if (!target.startsWith(realMemDir + sep)) return null;
  // Refuse to follow a planted symlink at the final component.
  if (existsSync(target) && lstatSync(target).isSymbolicLink()) return null;

  // Atomic publish: write a sibling temp file, then rename over the target
  // so a crash mid-write can never truncate MEMORY.md/USER.md in place.
  // (Hermes owns these files; a torn write would corrupt agent memory.)
  const tmpTarget = `${target}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(tmpTarget, options.content, "utf8");
    renameSync(tmpTarget, target);
  } catch (err) {
    try {
      unlinkSync(tmpTarget);
    } catch {
      // best-effort cleanup
    }
    throw err;
  }
  const stat = statSync(target);
  return {
    name: options.fileName,
    scope: "profile",
    sizeBytes: stat.size,
    updatedAt: stat.mtime.toISOString(),
    content: options.content,
  };
}

function scanArtifactsDir(
  rootDir: string,
  scope: "profile" | "global",
  profileSlug: string | null,
  depth = 0,
): ArtifactSummaryDto[] {
  if (!existsSync(rootDir) || depth > 2) return [];
  const items: ArtifactSummaryDto[] = [];
  let entries: Dirent[];
  try {
    entries = readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const entry of entries) {
    if (entry.name.startsWith(".") || SECRET_FILENAME_RE.test(entry.name)) continue;
    const fullPath = join(rootDir, entry.name);
    if (entry.isDirectory()) {
      if (depth < 2) {
        items.push(...scanArtifactsDir(fullPath, scope, profileSlug, depth + 1));
      }
      continue;
    }
    if (!entry.isFile()) continue;
    try {
      const stat = statSync(fullPath);
      const ext = extname(entry.name).toLowerCase();
      const relId = Buffer.from(`${scope}:${profileSlug ?? "global"}:${entry.name}`, "utf8").toString("base64url");
      items.push({
        id: relId,
        name: entry.name,
        scope,
        profileSlug,
        extension: ext,
        sizeBytes: stat.size,
        updatedAt: stat.mtime.toISOString(),
        previewable: PREVIEWABLE_EXTENSIONS.has(ext) && stat.size <= 512_000,
      });
    } catch {
      // Skip unreadable file
    }
  }
  return items;
}

/**
 * Lists safe artifacts from ~/.hermes/artifacts/ and ~/.hermes/profiles/<slug>/artifacts/.
 */
export function discoverHermesArtifacts(options: { hermesHome: string; profileSlug?: string }): ArtifactSummaryDto[] {
  const results: ArtifactSummaryDto[] = [];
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
  if (options.profileSlug && safeSlug(options.profileSlug)) {
    const profileDir = resolve(options.hermesHome, "profiles", options.profileSlug, "artifacts");
    if (underHome(profileDir)) {
      results.push(...scanArtifactsDir(profileDir, "profile", options.profileSlug));
    }
  }
  const globalDir = resolve(options.hermesHome, "artifacts");
  if (underHome(globalDir)) {
    results.push(...scanArtifactsDir(globalDir, "global", null));
  }
  return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Safely reads a previewable artifact by its encoded ID with strict realpath containment.
 */
export function readHermesArtifactContent(options: {
  hermesHome: string;
  artifactId: string;
}): { name: string; content: string; extension: string } | null {
  let decoded: string;
  try {
    decoded = Buffer.from(options.artifactId, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const parts = decoded.split(":");
  if (parts.length < 3) return null;
  const scope = parts[0];
  const profileSlug = parts[1];
  const fileName = basename(parts.slice(2).join(":"));
  if (!fileName || fileName.startsWith(".") || SECRET_FILENAME_RE.test(fileName)) return null;

  const rootDir =
    scope === "profile" && profileSlug && safeSlug(profileSlug)
      ? resolve(options.hermesHome, "profiles", profileSlug, "artifacts")
      : resolve(options.hermesHome, "artifacts");

  if (!existsSync(rootDir)) return null;
  const realRoot = realpathSync(rootDir);
  try {
    if (!realRoot.startsWith(realpathSync(options.hermesHome) + sep)) return null;
  } catch {
    return null;
  }

  const findFile = (dir: string, depth = 0): string | null => {
    if (depth > 2) return null;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const p = join(dir, entry.name);
      if (entry.isFile() && entry.name === fileName) return p;
      if (entry.isDirectory()) {
        const nested = findFile(p, depth + 1);
        if (nested) return nested;
      }
    }
    return null;
  };

  const found = findFile(rootDir);
  if (!found) return null;
  const realFile = realpathSync(found);
  if (!realFile.startsWith(realRoot + sep)) return null;
  const ext = extname(fileName).toLowerCase();
  if (!PREVIEWABLE_EXTENSIONS.has(ext)) return null;
  const stat = statSync(realFile);
  if (stat.size > 512_000) return null;

  return {
    name: fileName,
    extension: ext,
    content: readFileSync(realFile, "utf8"),
  };
}
