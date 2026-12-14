---
version: alpha
name: Hermes 365
description: Quiet, high-density Microsoft Teams workspace built on Fluent UI v9—combining Linear's operational precision, Raycast's keyboard fluency, and native Teams theme fidelity.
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

Hermes 365 is an operational workspace for managing a real organization of autonomous Hermes agents inside Microsoft Teams. Its visual language is **quiet, structured, and high-density**: built natively on **Fluent UI v9 (`@fluentui/react-components`)** so it feels indistinguishable from a first-party Microsoft Teams experience while delivering the keyboard speed of Raycast and the calm clarity of Linear.

### Non-Negotiable Anti-Patterns
- No decorative gradients, glowing borders, neon accents, or "AI sparkle" clichés.
- No nested cards-inside-cards; use hairline dividers (`colorNeutralStroke2`) and subtle tonal surface elevation (`colorNeutralBackground1` / `colorNeutralBackground2`).
- No oversized marketing headings or vanity KPI tiles; every pixel earns its place with live operational state.

## Colors

At runtime, every color resolves through **Fluent UI v9 semantic tokens** bound dynamically to `teamsJs.app.getContext().app.theme` (`teamsLightTheme`, `teamsDarkTheme`, `teamsHighContrastTheme`):
- **Primary Text (`colorNeutralForeground1`):** `#242424` (light) / `#FFFFFF` (dark).
- **Secondary Text (`colorNeutralForeground2`):** `#616161` (light) / `#D6D6D6` (dark).
- **Accent (`colorBrandBackground`):** Teams Brand Indigo `#5B5FC7` (light) / `#7F85F5` (dark)—reserved strictly for primary CTAs, active navigation indicators, and keyboard focus rings.
- **Semantic Status:** Green (`#107C10`) for healthy/completed, Amber (`#C57A00`) for pending approval/paused, Red (`#C50F1F`) for blocked/failed/disconnected, Blue (`#0F6CBD`) for active execution.
- All foreground/background pairs must meet or exceed **WCAG 2.2 AA** (`>= 4.5:1` for normal text, `>= 3:1` for UI controls).

## Typography

- **System-Native Precision:** `Segoe UI Variable` on Windows, `SF Pro` / `-apple-system` on macOS, paired with `SF Mono` / `Cascadia Code` for execution logs, Git branches, tool payloads, and session IDs.
- **Tabular Numerals:** `font-variant-numeric: tabular-nums` on all task counts, token counters, durations, and timestamps so live updates never jitter layout.
- **Restrained Scale:** Maximum heading size `24px` (`1.5rem`); primary UI density centered on `14px` (`0.875rem`) body and `12px` (`0.75rem`) metadata labels.

## Layout & Spacing

- **4px Base Grid:** Tight, consistent rhythm (`4 / 8 / 12 / 16 / 24px`).
- **Workspace Shell:**
  - Compact left navigation rail (`220px` collapsible to `56px` on narrow Teams panes) with Organization scope + pinned Projects.
  - Persistent top utility bar (`44px`) containing contextual breadcrumb, global **Command Palette (`⌘K`)** trigger, active execution pill, pending approval badge, and connection health indicator.
  - Optional right-hand **Inspector Drawer (`360px–420px`)** for progressive disclosure of tool calls, task details, or approval payloads without leaving the active view.
- **Responsive Adaptation:** Gracefully adapts from wide desktop Teams windows to narrow Teams side-by-side panes and mobile webviews.

## Components

- **Command Palette (`⌘K`):** Instant fuzzy jump across all ~80 existing Hermes agents, projects, Kanban tasks, pending approvals, and quick actions (`New Project`, `Ask Chief of Staff`, `Pause All`).
- **Agent Identity Chip:** Consistent avatar, display name, profile section badge (from `profile.yaml` `ui_meta.hermes-bots`), live status dot (`idle`, `running`, `awaiting-approval`, `offline`), and active model label.
- **Approval Card (Teams Adaptive Card + In-App Row):** Structured action summary, exact affected resource (repo/branch/SharePoint site/email recipient), risk tier badge, Approve / Deny / Inspect actions, and immutable post-decision audit state.
- **Execution Inspector:** Collapsible timeline of tool calls, duration, stdout/stderr excerpts (redacted of secrets), live **Steer** input, and **Stop** button.
- **Kanban Board:** Clean horizontal columns (`Triage`, `Todo`, `Ready`, `In Progress`, `Review`, `Blocked`, `Done`) reflecting native Hermes Kanban state, with dependency links and assignee filters.

## Motion & Accessibility

- **Purposeful, Interruptible Motion:** Fast micro-transitions (`120ms–180ms`, `cubic-bezier(0.2, 0, 0, 1)`) for drawer slide-ins, expandable tool details, agent state transitions, and streaming text cursors.
- **Reduced Motion:** Strictly honor `@media (prefers-reduced-motion: reduce)` by disabling transforms and falling back to instant state updates.
- **Keyboard-First:** Full keyboard navigation across lists, Kanban columns, modals, and command palette; visible focus rings (`2px solid` Fluent focus stroke); ARIA live regions (`aria-live="polite"`) for streaming agent replies and approval alerts.

## Core Application Views (14 Views)

1. **Home & Organizational Overview** (live health, pending approvals, active runs, recent briefs)
2. **Chief of Staff Workspace** (persistent executive thread + portfolio actions)
3. **Project Portfolio** (all bound/imported projects, status, active agents, Git/SharePoint links)
4. **Project Workspace** (channel-bound overview, tabs for Conversations, Agents, Kanban, Activity, Docs, Decisions, Deliverables, Settings)
5. **Agent Directory** (searchable/filterable across all ~80 Hermes profiles grouped by `sectionName`)
6. **Agent Conversation** (1:1 streaming session with model lock, fork, and session history)
7. **Multi-Agent Discussion** (structured debate room with turn budget, distinct agent speakers, and "Post Summary to Channel")
8. **Kanban Board** (native Hermes Kanban view + swarm creation + review verdicts)
9. **Execution Inspector** (live SSE run timeline, tool payloads, steer, cancel)
10. **Approval Center** (unified queue synced with Teams Adaptive Cards and macOS alerts)
11. **Knowledge Workspace** (linked SharePoint libraries, decision log, provenance links)
12. **Notifications** (proactive activity feed & escalation history)
13. **Automation Management** (Hermes `/api/jobs` schedules, pause/resume, concurrency caps)
14. **Settings & Diagnostics** (Entra/Tenant allowlist, Tailscale Funnel status, Hermes gateway capability matrix, backup/restore)
