# Hermes 365 — Prioritized Implementation Backlog

Each epic maps directly to a roadmap phase and has explicit acceptance criteria.

## Phase 1 — Integration Foundation
- **P1-01 Monorepo & Tooling Bootstrap:** Initialize `pnpm` workspaces (`pnpm-workspace.yaml`, root `package.json`, strict `tsconfig.base.json`, ESLint, Vitest, `.gitignore`, `.env.example`, `LICENSE`).
- **P1-02 Shared Contracts (`packages/contracts`):** Zod schemas + OpenAPI definitions for `AgentProfile`, `HermesCapabilities`, `RunEvent`, `ApprovalRequest`, `ProjectContext`, `HealthStatus`, and SSE envelopes.
- **P1-03 Local Persistence (`packages/persistence`):** SQLite (WAL mode) with versioned migrations for `projects`, `conversation_mappings`, `processed_activities`, `approval_requests`, `principals`, `project_memberships`, and append-only `audit_events`.
- **P1-04 Auth & Allowlist (`packages/auth`):** Entra ID JWT/JWKS verifier, single-tenant `ALLOWED_TENANT_ID` + `ALLOWED_USER_OIDS` fail-closed middleware, approval nonce validator, and output secret/CoT redactor.
- **P1-05 Hermes Client (`packages/hermes-client`):** Read-only profile scanner (`~/.hermes/profiles/*/profile.yaml`, excluding secrets), capability negotiator (`GET /v1/capabilities`), `/p/{profile}/v1/runs` client with `Idempotency-Key` & `X-Hermes-Session-Key`, SSE event stream consumer, and `/approval`, `/clarify`, `/steer`, `/stop` actions.
- **P1-06 Teams Bot Adapter (`packages/teams-adapter`):** `@microsoft/teams.apps@2.3.0` integration handling 1:1 DMs, `@mentions`, async ack + proactive replies, and basic Adaptive Card approvals.
- **P1-07 Integration Service (`services/integration`):** Fastify/Express host binding `/api/messages`, `/api/v1/*`, `/healthz`, and loopback-only `/local/diagnostics` with rate limiting, body limits, CSP, and graceful shutdown.
- **P1-08 Teams App Package & Tailscale Funnel (`apps/teams`, `infrastructure/tailscale`):** Manifest `v1.31` (with `supportsChannelFeatures: "tier1"` and `nestedAppAuthInfo`), icons, manifest packager script, and Tailscale Funnel setup script + `TunnelProvider` interface.

## Phase 2 — Premium Teams Workspace
- **P2-01 Design System (`packages/ui`):** Fluent UI v9 theme provider synced to `teamsJs.app.registerOnThemeChangeHandler`, tokens from `DESIGN.md`, Agent Identity Chip, Status Pill, Command Palette (`⌘K`), Inspector Drawer.
- **P2-02 Web & Teams Tab App (`apps/web`):** React 19 + Vite + MSAL NAA (`@azure/msal-browser` + `@microsoft/teams-js`) with standalone browser fallback.
- **P2-03 Core Views:** Home Overview, Chief of Staff Workspace, Agent Directory (grouped by `ui_meta.hermes-bots.sectionName`), Agent Conversation (live SSE streaming + session resume/fork), Execution Inspector (tool calls + steer/cancel), Settings & Diagnostics.

## Phase 3 — Multi-Project Collaboration
- **P3-01 Project Registry & Importer (`packages/project-management`):** Import existing Hermes projects (`hermes project list`) without moving files; idempotent multi-step project provisioning workflow with approval gate.
- **P3-02 Channel-to-Project Binding:** Teams Channel Tab auto-resolves `channelId` → authorized `ProjectContext`; Project Workspace view with all project sub-tabs.
- **P3-03 Native Kanban & Worktree Bridge:** Structured wrapper over `hermes kanban` (`boards`, `create`, `swarm`, `link`, `request-review`, `watch`) and `hermes worktree` enforcing isolated worktrees for all modifying tasks.
- **P3-04 Multi-Agent Discussion Mode:** `DiscussionOrchestrator` with bounded turn budgets, loop protection, live Tab debate view, and concise decision summary posted to Teams channel.

## Phase 4 — Microsoft 365 Productivity
- **P4-01 Graph Client (`packages/microsoft-graph`):** Scoped SharePoint site/library linking + approved folder/doc creation; one-way Hermes Kanban → Planner milestone push; Outlook/Calendar read + draft-only with explicit send approval.
- **P4-02 Full Adaptive Card & Message Extension Suite:** All 10 interactive Adaptive Card templates + Teams Message Extensions converting messages into tasks, requirements, bugs, decisions, and knowledge entries.
- **P4-03 Cross-Surface Approval Center & Knowledge Workspace:** Unified approval queue syncing Teams Cards ↔ Tab ↔ macOS, plus provenance-tracked Knowledge & Decision Log views.

## Phase 5 — Native macOS Companion
- **P5-01 SwiftPM Menu Bar App (`apps/macos`):** SwiftUI/AppKit menu bar utility displaying Hermes gateway, integration service, Teams, Tailscale Funnel health, active runs, and pending approvals.
- **P5-02 Keychain, `launchd` & Onboarding Wizard:** Store secrets in macOS Keychain, manage `launchd` LaunchAgents (`infrastructure/launchd/`), native macOS notifications, and guided setup wizard detecting local Hermes paths.

## Phase 6 — Production Hardening
- **P6-01 Security & Resilience Suite:** Prompt-injection tests, path traversal tests, token expiration, tunnel drop/reconnect, Mac sleep/wake recovery, and multi-project isolation tests.
- **P6-02 Accessibility, E2E & Open-Source Polish:** WCAG 2.2 AA audit, Playwright E2E + visual regression, complete tenant/Entra/Tailscale setup docs, and release automation.
