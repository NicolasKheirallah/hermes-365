# Hermes 365 — Comprehensive Missing Functions & Feature Backlog

**Audit Date:** 2026-12-14  
**Baseline:** `v0.1.0` (Phases 0–6 core implemented, 10 TS packages + Vite SPA + Swift 6 macOS companion + Azure Bot F0 / Entra ID / Tailscale Funnel provisioned)

This document catalogs every missing function, partial workflow, and production-polish gap between the current `v0.1.0` implementation and a true **10/10 enterprise-ready open-source release**.

---

## Priority Legend

- **P0 (Immediate / Production-Blocking):** Needed for seamless daily live use in Microsoft Teams.
- **P1 (Core Spec Completion):** Explicitly specified product features not yet wired end-to-end.
- **P2 (Power-User & Native Polish):** High-impact UX, macOS, and M365 productivity upgrades.
- **P3 (Open-Source & Distribution):** Packaging, CI hardening, Docker, and community readiness.

---

## 1. Hermes Runtime & Deep Orchestration (`packages/hermes-client`, `packages/project-management`, `plugins/hermes365`)

| Priority | Missing Function / Feature | Current State | Target Implementation |
|---|---|---|---|
| **P0** | **Live Hermes `api_server` Auto-Verification & Setup Helper** | `/local/diagnostics` reports `gatewayReachable: false` until user manually enables `API_SERVER_ENABLED=true` in `~/.hermes/.env` | Add `scripts/verify-hermes-gateway.mjs` to check loopback port `8642`, validate `API_SERVER_KEY` match, and test a real round-trip `/p/chief-of-staff/v1/health`. |
| **P0** | **Session History Browser, Resume, Fork & Model Lock** | `ConversationView` starts fresh in-memory turns | Wire `GET /p/{profile}/api/sessions`, `/messages`, `POST /fork`, and `POST /model` into `HermesGatewayClient`, Integration Service, and a collapsible session sidebar in `ConversationView`. |
| **P1** | **Full Native Hermes Kanban Actions** | Supports `list` and `create` | Add `assign`, `reassign`, `set-model`, `link`/`unlink` dependencies, `block`/`unblock`, `schedule`, `request-review`, `request-changes`, `reopen-review`, `complete`, `specify`, `decompose`, and `watch` (live task event stream). |
| **P1** | **Native Hermes Kanban Swarms** | Not yet wired | Expose `hermes kanban swarm` (parallel workers → verifier → synthesizer graph) via API and a "Launch Swarm" dialog in `ProjectsView`. |
| **P1** | **Live Git Worktree Execution & Diff Review** | `worktree-guard.ts` plans paths & enforces `realpath` boundaries | Wire actual `hermes worktree` / `git worktree add` execution, show live `git diff --stat` inside Execution Inspector, and gate `git push` / PR merge behind an Approval Card. |
| **P1** | **Hermes Room Grants Integration** | `DiscussionOrchestrator` runs sequential `/v1/runs` | Integrate native `/p/{profile}/v1/room-members/invitations`, `/grants/refresh`, `/grants/revoke`, and `/runs/close` when `capabilities.roomGrants === true`. |
| **P1** | **Global Emergency Kill-Switch (`hermes pause` / `resume`)** | Documented only | Add `POST /api/v1/system/pause` & `/resume` calling `hermes pause` / `hermes resume`, exposed as a prominent safety control in the Top Utility Bar and macOS companion. |
| **P2** | **Measured Token Usage, Model Consumption & Cost Telemetry** | Not yet surfaced | Query Hermes `quota` / analytics endpoints to display per-agent and per-project token usage (`measured`) and estimated inference cost (`estimated`). |
| **P2** | **Read-Only Agent Memory & Skill Browser** | Only skill directory names are listed | Add read-only inspection of profile skills and `MEMORY.md` metadata, plus an approval-gated workflow for installing new skills. |

---

## 2. Microsoft Teams Platform Depth (`packages/teams-adapter`, `apps/teams`, `services/integration`)

| Priority | Missing Function / Feature | Current State | Target Implementation |
|---|---|---|---|
| **P0** | **In-Place Adaptive Card Update After Approval** | Approving updates SQLite & forwards to Hermes, but original Teams card remains clickable | Store Teams `activityId` on `approval_requests` and call `PUT {serviceUrl}/v3/conversations/{id}/activities/{activityId}` to replace Approve/Deny buttons with an immutable decision receipt. |
| **P0** | **Bot Slash Commands (`/status`, `/approvals`, `/projects`, `/help`)** | Declared in manifest `commandLists`, not yet branched in `TeamsBotHandler` | Intercept `/status`, `/approvals`, `/projects`, `/pause`, `/resume`, and `/help` directly in `TeamsBotHandler` and reply immediately with structured Adaptive Cards. |
| **P0** | **Message Extension Interactive Task Module (`fetchTask` + `submitAction`)** | `parseMessageExtensionAction` converts decisions, doesn't return Task Module UI or create Kanban tasks yet | Return an Adaptive Card Task Module on `composeExtension/fetchTask` (pre-filled with message text, project picker, assignee picker) and execute `cliBridge.createKanbanTask` or `store.recordDecision` on submit. |
| **P1** | **Teams File Attachment Download & Quarantine** | `validateTeamsAttachment` exists, not yet wired to inbound `activity.attachments` | Download authorized Teams attachments using Bot OAuth token, validate size/extension/path, save to isolated project quarantine folder, and pass safe paths to Hermes. |
| **P1** | **Channel Thread Context Resolution** | Single-message dispatch only | Fetch/track `replyToId` thread context in channel conversations so agents see prior thread messages (wrapped in `[UNTRUSTED_EXTERNAL_DATA]`). |
| **P1** | **Teams Activity Feed Notifications** | Proactive chat messages only | Call Microsoft Graph `POST /users/{id}/teamwork/sendActivityNotification` for high-risk approvals, blocker escalations, and milestone completions with deep links into the Teams Tab. |
| **P2** | **Project Proposal Card Action Handler (`h365_project_proposal`)** | Card builder exists (`buildProjectProposalCard`) | Handle `h365_project_proposal` submit action in `TeamsBotHandler` to trigger idempotent project provisioning upon approval. |

---

## 3. Microsoft 365 Productivity Workloads (`packages/microsoft-graph`, `services/integration`, `apps/web`)

| Priority | Missing Function / Feature | Current State | Target Implementation |
|---|---|---|---|
| **P1** | **MSAL NAA Separate Graph Token Acquisition in `apps/web`** | `HermesAuthClient` acquires custom API scope (`access_as_user`) only | Add `acquireGraphToken(scopes)` with incremental consent for `Sites.Selected`, `Tasks.ReadWrite`, `Calendars.Read`, and `Mail.ReadWrite`, passing `X-Graph-Access-Token` on M365 routes. |
| **P1** | **SharePoint Site Picker & Document Browser UI** | Backend `GET /api/v1/projects/:id/sharepoint` exists | Add SharePoint site linking, folder/document list, version metadata, and approval-gated folder/document creation inside `KnowledgeView`. |
| **P1** | **Planner One-Way Push Idempotency & UI** | Backend `POST /api/v1/projects/:id/planner/push` creates new tasks | Add `planner_task_mappings` SQLite table (`kanban_task_id` → `planner_task_id`) so re-pushing updates existing Planner tasks instead of duplicating them; add "Push Milestone to Planner" button in `ProjectsView`. |
| **P2** | **Executive Briefing & Outlook Draft Workflow** | Backend `POST /api/v1/projects/:id/outlook/draft` exists | Add "Generate Weekly Executive Briefing" action in Chief of Staff workspace that pulls Calendar context + Kanban stats, drafts an Outlook email, and gives a 1-click link to review/send in Outlook. |

---

## 4. Premium Web & Teams Tab UX (`apps/web`, `packages/ui`)

| Priority | Missing Function / Feature | Current State | Target Implementation |
|---|---|---|---|
| **P0** | **Real-Time Cross-Surface Event Bus (SSE/WS)** | UI refreshes data on mount or manual button click | Add `GET /api/v1/events` SSE hub broadcasting `approval.created`, `approval.decided`, `run.started`, `run.completed`, and `health.changed` live to all connected Tabs/Web clients. |
| **P1** | **Multi-Agent Discussion Live Streaming & "Post Summary to Channel"** | `POST /api/v1/projects/:id/discussions` waits until all turns finish | Stream each specialist agent's turn live via SSE into `ProjectsView`, and add a "Post Synthesis to Teams Channel" button sending an Architecture/Decision Adaptive Card. |
| **P1** | **Project Provisioning Wizard & Project Settings View** | Projects can be imported or created via API | Add a guided "New Project" wizard (name, objectives, repo path, SharePoint site, approval tier, specialist agents) and a dedicated **Project Settings** tab inside `ProjectsView`. |
| **P1** | **Responsive Collapsible Rail & Mobile Teams Layout** | Fixed `220px` left rail | Add `220px` ↔ `56px` collapse toggle (`150ms` transition) and responsive drawer navigation for narrow Teams panes and Teams Mobile. |
| **P1** | **Deliverables & Milestones Project Sub-Tab** | Projects view has Kanban & Discussion tabs | Add **Overview**, **Deliverables / Worktree Diffs**, and **Decisions** sub-tabs directly inside each Project Workspace. |
| **P2** | **Skeleton Loaders, Toast Feedback & Rich Markdown Rendering** | Plain `pre-wrap` text in `ConversationView` | Render Markdown (headings, code blocks with copy button, tables, lists) cleanly in agent replies; add Fluent `Skeleton` loaders and `Toaster` notifications. |
| **P2** | **Bespoke Brand Vector Mark & Icons** | Minimal geometric PNG placeholders | Design a crisp custom Hermes 365 vector emblem exported to `apps/teams/color.png` (192×192), `outline.png` (32×32), favicon, and macOS `.icns`. |

---

## 5. Native macOS Companion (`apps/macos`)

| Priority | Missing Function / Feature | Current State | Target Implementation |
|---|---|---|---|
| **P1** | **Background Health Polling Timer** | Fetches `/local/diagnostics` only when popover opens | Add a 15-second background `Task` timer updating the menu bar icon and approval badge continuously. |
| **P1** | **Native macOS Approval Notifications (`UNUserNotificationCenter`)** | Not yet wired | Fire native macOS alerts whenever `pendingApprovalsCount` increases, with interactive **Approve / Deny / Open** notification actions. |
| **P1** | **Built-In Diagnostic Log Viewer & Local Token Auth** | `SetupWindowView` manages Keychain & Hermes path | Add a live tail viewer for `~/.hermes365/logs/` and send `Authorization: Bearer <localDiagToken>` from Keychain on `/local/diagnostics`. |
| **P2** | **Guided First-Run Onboarding Wizard** | Single settings form | Multi-step wizard verifying: (1) Hermes installation & `API_SERVER_ENABLED`, (2) Tailscale Funnel status, (3) Entra/Bot credentials in Keychain, (4) Live `/healthz` green check. |
| **P3** | **Signed `.app` Bundle, `.dmg` & Homebrew Cask** | SwiftPM executable only | Package as a proper `Hermes365Companion.app` bundle (required for `SMAppService` login item and `UNUserNotificationCenter` permissions) with release automation. |

---

## 6. Security, Reliability, Testing & Open-Source Hardening

| Priority | Missing Function / Feature | Current State | Target Implementation |
|---|---|---|---|
| **P1** | **Startup Run Reconciliation & Sleep/Wake Recovery** | `reconcileActiveRuns()` helper exists in `HermesGatewayClient` | Persist `active_runs` in SQLite and automatically call `reconcileActiveRuns()` on service startup and tunnel/gateway reconnect. |
| **P1** | **Persistent Per-Principal Rate Limiter & Attachment Scanner** | In-memory IP rate limiter | Track rate limits per Entra `oid` + conversation ID, and add MIME magic-byte verification (not just file extension) for attachments. |
| **P1** | **Playwright E2E + Automated `axe-core` WCAG 2.2 AA Suite** | 21 Vitest unit/mocked-integration tests + 2 Swift XCTests | Add Playwright browser tests covering all views in Light, Dark, and High-Contrast themes with zero `axe-core` AA violations and visual regression snapshots. |
| **P1** | **Adversarial Prompt-Injection & Multi-Project Isolation Test Suite** | Basic untrusted-data framing & path-traversal tests | Add end-to-end adversarial tests verifying poisoned SharePoint/Teams inputs cannot trigger unapproved tools or cross-project repo access. |
| **P2** | **CI Secret Scanning & Supply-Chain Audit** | `.github/workflows/ci.yml` runs build + Vitest + Swift | Add `gitleaks` secret scanning and `pnpm audit --audit-level=high` to CI. |
| **P3** | **Optional Docker Deployment (`infrastructure/docker/`)** | Mentioned in architecture, not yet authored | Add `Dockerfile` + `docker-compose.yml` for users running the integration service in containers. |
| **P3** | **Dedicated Plugin Development & API Reference Docs** | OpenAPI available at `/api/v1/openapi.json` | Add `docs/PLUGIN_DEVELOPMENT.md` (documenting `plugins/hermes365/`) and `CONTRIBUTING.md` following PnP community standards. |
