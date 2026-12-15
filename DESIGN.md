---
version: alpha
name: Hermes 365
description: Quiet, high-density Microsoft Teams workspace built on Fluent UI v9 — operational precision, keyboard fluency, native Teams theme fidelity, and a warm editorial minimalism (generous whitespace, hairline rules, one italic accent, numbered sections, human microcopy).
colors:
  primary: "#242424"
  secondary: "#616161"
  tertiary: "#5B5FC7"
  neutral: "#FAFAFA"
  surface: "#FFFFFF"
  surface-subtle: "#F5F5F5"
  border-subtle: "#E0E0E0"
  status-success: "#107C10"
  status-warning: "#C57A00"
  status-danger: "#C50F1F"
  status-info: "#0F6CBD"
typography:
  h1:
    fontFamily: "Segoe UI Variable, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: 1.5rem
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.015em"
  h2:
    fontFamily: "Segoe UI Variable, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: 1.125rem
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  body-md:
    fontFamily: "Segoe UI Variable, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.45
  caption:
    fontFamily: "Segoe UI Variable, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: 0.75rem
    fontWeight: 500
    lineHeight: 1.35
  code:
    fontFamily: "SF Mono, Cascadia Code, ui-monospace, monospace"
    fontSize: 0.8125rem
    fontWeight: 400
    lineHeight: 1.5
  serif-accent:
    fontFamily: "Segoe UI Variable, -apple-system, BlinkMacSystemFont, sans-serif"
    fontStyle: "italic"
    usage: "One accent word/phrase per view maximum (PageHeader titleAccent) and Markdown blockquotes, never body text, never loaded from the web"
rounded:
  sm: 4px
  md: 6px
  lg: 8px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  macro: 32px
components:
  button-primary:
    backgroundColor: "{colors.tertiary}"
    textColor: "#FFFFFF"
    rounded: "{rounded.sm}"
    padding: 8px
  button-primary-hover:
    backgroundColor: "#4F52B2"
    textColor: "#FFFFFF"
  surface-panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.primary}"
    rounded: "{rounded.lg}"
    padding: 16px
  command-palette:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.primary}"
    rounded: "{rounded.lg}"
    padding: 12px
---

## Overview

Hermes 365 is an operational workspace. It helps you manage a real organization of autonomous Hermes agents inside Microsoft Teams. Its visual language is **quiet, structured, and high-density with an editorial layer**. It is built natively on **Fluent UI v9 (`@fluentui/react-components`)**. It feels indistinguishable from a first-party Microsoft Teams experience. It delivers command-palette keyboard speed, calm clarity, and warm editorial restraint. That restraint shows in generous whitespace. It shows in hairline rules instead of boxes. Quiet group-label eyebrows appear where they carry information (Workspace · Organization · Operations). Each view has exactly one italic accent phrase (Microsoft default Segoe UI). Microcopy stays plain and human. The editorial layer is typography and rhythm only. Every color still resolves through Fluent semantic tokens bound to the Teams theme. Light, dark, and high-contrast themes therefore remain first-class.

### Non-negotiable anti-patterns
- No decorative gradients, glowing borders, neon accents, or "AI sparkle" clichés.
- No nested cards-inside-cards; use hairline dividers (`colorNeutralStroke2`) and subtle tonal surface elevation (`colorNeutralBackground1` / `colorNeutralBackground2`).
- No oversized marketing headings or vanity KPI tiles; every pixel earns its place with live operational state.
- No invented metrics, deltas, or filler activity: numbers are real, labelled, and traceable to live state.
- No emoji in UI text; no pill-everything; no display/body font split (the single italic accent only).

## Quality bar

Evaluate changes against these dimensions with file/line evidence or screenshots. Anything unmeasured is marked estimated or unavailable; it is never passed by assertion.

Visual hierarchy · layout rhythm · typography · color & elevation restraint · component consistency · navigation findability · task-path efficiency · microcopy & human voice · complete states (loading/empty/error/success) · accessibility (WCAG 2.2 AA) · responsiveness (375px pane → 1920px, 200% zoom) · motion quality & reduced-motion · data truthfulness (no invented numbers) · ops-appropriate density · specificity/brand identity (neighbor test) · signature delight (one memorable detail) · performance hygiene · dark & high-contrast fidelity · first-run/empty experience · error recovery clarity · keyboard fluency · polish details · trust & safety signaling · cross-surface cohesion.

## Colors

At runtime, every color resolves through **Fluent UI v9 semantic tokens** bound dynamically to `teamsJs.app.getContext().app.theme` (`teamsLightTheme`, `teamsDarkTheme`, `teamsHighContrastTheme`).
- **Primary Text (`colorNeutralForeground1`):** `#242424` (light) / `#FFFFFF` (dark).
- **Secondary Text (`colorNeutralForeground2`):** `#616161` (light) / `#D6D6D6` (dark).
- **Accent (`colorBrandBackground`):** Teams Brand Indigo `#5B5FC7` (light) / `#7F85F5` (dark). Reserve it strictly for primary CTAs, active navigation indicators, and keyboard focus rings.
- **Semantic Status:** Green (`#107C10`) means healthy or completed. Amber (`#C57A00`) means pending approval or paused. Red (`#C50F1F`) means blocked, failed, or disconnected. Blue (`#0F6CBD`) means active execution.
- All foreground/background pairs must meet or exceed **WCAG 2.2 AA** (`>= 4.5:1` for normal text, `>= 3:1` for UI controls).

## Typography

- **System-Native Precision:** Use `Segoe UI Variable` on Windows. Use `SF Pro` / `-apple-system` on macOS. Pair them with `SF Mono` / `Cascadia Code` for execution logs, Git branches, tool payloads, and session IDs.
- **Tabular Numerals:** `font-variant-numeric: tabular-nums` on all task counts, token counters, durations, and timestamps so live updates never jitter layout.
- **Restrained Scale:** Maximum heading size `24px` (`1.5rem`); primary UI density centered on `14px` (`0.875rem`) body and `12px` (`0.75rem`) metadata labels.
- **Editorial Accent (the one sanctioned exception):** Exactly one word or phrase per view may render as an italic accent in the Microsoft default font (Segoe UI). No serif faces, no webfont loads. Render it via `PageHeader titleAccent` or an `<em>` in the Home heading. Markdown blockquotes use the same stack. This is the Hermes 365 signature. It never applies to body text, controls, or data. Its color still comes from Fluent tokens.
- **Group Eyebrows:** Quiet `11px` semibold tracked labels (`PageHeader eyebrow`, nav group labels `Workspace` / `Organization` / `Operations`) are informational wayfinding. They are `aria-hidden` where the adjacent heading/nav already carries the name. They are never decorative all-caps chrome above body copy. They are never decorative numerals. A label earns its place by naming the group, not by counting it.
- **Accent = Hermes's Voice:** The italic accent is a named brand device, not decoration. It marks Hermes's own voice, the wordmark "365", and the directive headline accent. It also marks the Inspector title, the one `titleAccent` word in a page title, and agents' quoted words (Markdown blockquotes). It appears nowhere else.
- **Mono Utility:** one stack everywhere: `SF Mono, Cascadia Code, ui-monospace, monospace` at `12px` (code blocks `12.5px/1.55`); prefer `tokens.fontFamilyMonospace` when the Fluent theme provides it. No per-view one-off mono stacks or sizes.

## Layout & spacing

- **4px Base Grid:** Tight, consistent rhythm (`4 / 8 / 12 / 16 / 24px`).
- **Workspace Shell:**
  - Compact left navigation rail (`248px` collapsible to `68px` on narrow Teams panes) with Organization scope + pinned Projects.
  - A persistent top utility bar (`52px`) contains a contextual breadcrumb. It holds the global **Command Palette (`⌘K`)** trigger. It also holds an active execution pill, a pending approval badge, and a connection health indicator.
  - An optional right-hand **Inspector Drawer (`min(340px, 88vw)`)** shows tool calls, task details, or approval payloads. Progressive disclosure avoids leaving the active view.
  - **Density:** Diagnostics → Appearance offers Comfortable (default) / Compact (persisted `zoom: 0.88` on the view wrapper; Compact toggle is hidden in Teams where theme is host-synced). Compact does not apply inside portal Dialogs (palette, model picker, task drawer), which render outside the zoomed wrapper.
  - **Rail org pulse:** the expanded rail footer shows live running/waiting counts under the version line.
- **Responsive Adaptation:** Gracefully adapts from wide desktop Teams windows to narrow Teams side-by-side panes and mobile webviews.
- **Setup wizard exception:** `apps/setup-ui` intentionally uses native platform styling (own CSS variables, dual-theme) instead of Fluent UI — it is a loopback-only provisioning tool, not a Teams surface; its own documented constraints (solid surfaces, visible focus rings, labelled controls) apply instead.

## Components

- **Command Palette (`⌘K` / `Ctrl K` on Windows):** Instant fuzzy jump across discovered Hermes agents, projects, views, and quick actions (`New Project`, `Ask Chief of Staff`, `Pause All`), with a persistent ≤5-item Recent group on empty query. Escape returns focus to the invoking control.
- **Shortcuts dialog (`?` key or topbar button, typing-guarded):** lists only shortcuts that verifiably exist (palette chords, `/` skills, Enter to send, Esc, Tab).
- **Agent Identity Chip:** Consistent avatar, display name, profile section badge (from `profile.yaml` `ui_meta.hermes-bots`), live status dot (`idle`, `running`, `awaiting-approval`, `offline`), and active model label.
- **Approval Card (Teams Adaptive Card + In-App Row):** Structured action summary. Exact affected resource: repo, branch, SharePoint site, or email recipient. Risk tier badge. Approve, Deny, and Inspect actions. Immutable post-decision audit state.
- **Execution Inspector:** Collapsible timeline of tool calls, duration, stdout/stderr excerpts (redacted of secrets), live **Steer** input, and **Stop** button.
- **Kanban Board:** Clean horizontal columns (`Triage`, `Todo`, `Scheduled`, `Ready`, `Running`, `Blocked`, `Review`, `Done`) reflecting native Hermes Kanban state, with dependency links, per-column rendering caps with Show-all toggles, text search, and an assignee filter dropdown.

## Motion & accessibility

- **Purposeful, Interruptible Motion:** Fast micro-transitions (`120ms–180ms`, `cubic-bezier(0.2, 0, 0, 1)`) for drawer slide-ins, expandable tool details, agent state transitions, and streaming text cursors.
- **Reduced Motion:** Strictly honor `@media (prefers-reduced-motion: reduce)` by disabling transforms and falling back to instant state updates.
- **Keyboard-First:** Full keyboard navigation covers the shell rail, lists, modals, and the command palette (wrap-around arrows, Escape focus-restore, shortcuts dialog). Kanban cards carry a keyboard model: ↑/↓ moves between cards in a column, Ctrl/⌘+←/→ moves the task to the adjacent column through the same move matrix as the dialog (focus returns to the moved card; unavailable direct moves say so). Visible focus rings use a `2px solid` Fluent focus stroke. ARIA live regions (`aria-live="polite"`) announce streaming agent replies and approval alerts.

## Core application surfaces (14 routed views; items 4, 7, and 9 below are sub-views or embedded panels, not separate routes)

1. **Home & Organizational Overview**. It shows live health, pending approvals, active runs, and recent briefs.
2. **Chief of Staff Workspace** (persistent executive thread + portfolio actions).
3. **Project Portfolio** (all bound/imported projects, status, active agents, Git/SharePoint links).
4. **Project Workspace** (project grid + detail with Discussions / Worktrees / Settings sub-tabs; decisions live in Knowledge; Kanban is its own page; see item 8).
5. **Agent Directory** (searchable/filterable across all local Hermes profiles grouped by `sectionName`; ~80 on the author's machine).
6. **Agent Conversation** (1:1 streaming session with model lock, fork, and session history).
7. **Multi-Agent Discussion** (structured debate room with turn budget, distinct agent speakers, and "Post Summary to Channel").
8. **Kanban Board** (standalone page: native Hermes board per project with a project switcher, swarm creation, task drawer, and review verdicts).
9. **Execution Inspector** (live SSE run timeline, tool payloads, steer, cancel).
10. **Approval Center** (unified queue synced with Teams Adaptive Cards and macOS alerts).
11. **Knowledge Workspace** (linked SharePoint libraries, decision log, provenance links).
12. **Notifications** (audit/activity log; approval-created events also trigger a best-effort server-side Teams activity ping via ActivityFire). Pending `TeamsActivity.Send` consent applies on the bot app.
13. **Automation Management** (Hermes `/api/jobs` schedules, pause/resume, concurrency caps).
14. **Settings & Diagnostics** (Entra/Tenant allowlist, Tailscale Funnel status, Hermes gateway capability matrix, measured token usage including cache/reasoning tokens). It also covers SQLite backup with a staged restore-apply UI. That UI offers pre-restore snapshots and rollback.
15. **Run deep-link landing** (`/app/runs/<id>?profile=<slug>` from Teams cards: status, output, error, token usage, back-to-agents exit).
16. **Channel config** (Teams channel tab at `/app/channel-config`: binds the channel to a project).
17. **Capabilities** (per-profile skills, toolsets, persistent memory, and artifacts browser).
