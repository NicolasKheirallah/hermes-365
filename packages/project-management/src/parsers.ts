import type { HermesKanbanBoardSummary, HermesKanbanTask } from "./hermes-cli-bridge.js";

/**
 * Kanban board/task output parsers (text-table and --json shapes), extracted
 * from hermes-cli-bridge.ts so both formats live in one domain home next to
 * the kanban-ops JSON task parser. The bridge re-exports these names; the
 * public package surface is unchanged. Types stay with the bridge (DTOs).
 */

export function parseHermesKanbanBoards(stdout: string): HermesKanbanBoardSummary[] {
  const boards: HermesKanbanBoardSummary[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("SLUG") || trimmed.startsWith("Current board:")) continue;
    const current = trimmed.startsWith("●") || trimmed.startsWith("*");
    const cleaned = trimmed.replace(/^[●*]\s*/, "");
    const parts = cleaned.split(/\s{2,}/);
    if (parts.length < 2) continue;
    const slug = (parts[0] ?? "").trim();
    const name = (parts[1] ?? "").trim();
    const countsRaw = parts[2] ?? "";
    const counts: Record<string, number> = {};
    for (const pair of countsRaw.split(",")) {
      const [k, v] = pair.split("=").map((s) => s.trim());
      if (k && v && !Number.isNaN(Number(v))) {
        counts[k] = Number(v);
      }
    }
    boards.push({ slug, name, counts, current, projectId: null });
  }
  return boards;
}

/** Parses `hermes kanban boards list --json`; null when output isn't that shape. */
export function parseHermesKanbanBoardsJson(stdout: string): HermesKanbanBoardSummary[] | null {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const boards: HermesKanbanBoardSummary[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    if (typeof e.slug !== "string" || !e.slug) continue;
    const counts: Record<string, number> = {};
    if (e.counts && typeof e.counts === "object") {
      for (const [k, v] of Object.entries(e.counts as Record<string, unknown>)) {
        if (typeof v === "number" && Number.isFinite(v)) counts[k] = v;
      }
    }
    boards.push({
      slug: e.slug,
      name: typeof e.name === "string" ? e.name : e.slug,
      counts,
      current: e.is_current === true,
      projectId: typeof e.project_id === "string" && e.project_id ? e.project_id : null,
    });
  }
  return boards;
}

export function parseHermesKanbanTasks(stdout: string, boardSlug: string): HermesKanbanTask[] {
  const tasks: HermesKanbanTask[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("ID") || trimmed.startsWith("─") || trimmed.startsWith("-")) {
      continue;
    }
    // Real CLI list lines are prefixed with the status column icon
    // ("✓ t_…  done  …", "◻ t_…  todo  …", "● t_…  running  …"). Without
    // stripping it, the parsed id is "✓ t_…" and every follow-up action
    // (edit/assign/comment/transition) is rejected as an unsafe identifier.
    const line = trimmed.replace(/^[^\p{L}\p{N}_]+\s+/u, "");
    // Supports tabular lines: "<id>  <status>  <assignee>  <title>"
    const parts = line.split(/\s{2,}/);
    const [id, status, assigneeRaw] = parts;
    if (parts.length >= 3 && id && status) {
      tasks.push({
        id,
        // Hermes' working status is "running"; normalize the legacy
        // "in_progress" spelling some boards/tooling may emit.
        status: status.toLowerCase() === "in_progress" ? "running" : status.toLowerCase(),
        assignee:
          parts.length >= 4 && assigneeRaw !== undefined && assigneeRaw !== "-" && assigneeRaw !== "(unassigned)"
            ? assigneeRaw
            : null,
        title: parts.slice(parts.length >= 4 ? 3 : 2).join(" "),
        boardSlug,
      });
    }
  }
  return tasks;
}
