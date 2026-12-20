# Changelog

Version history for Hermes 365. The single source of truth for the reported
service version is the root `package.json` (`SERVICE_VERSION` in
`@hermes365/contracts`, kept in parity by test).

## Unreleased (post-0.4.0) — 2026-12-20

- **Background Lifecycle & Packaging:** Hardened `launchd` template with
  `ExitTimeOut` (30s) and `ProcessType: Interactive`, shipped
  `infrastructure/launchd/com.hermes365.newsyslog.conf.template` +
  `renderNewsyslogConf()`, added opt-in activity-scoped macOS sleep prevention
  (`HERMES365_PREVENT_SLEEP=true` via `caffeinate -i` only while runs are
  active), and synced `scripts/package-macos-app.sh` version from root
  `package.json` with an `--install` flag.
- **Remote Teams Ops & Diagnostics:** Upgraded `/status` (and added `/ops`) to
  an interactive Adaptive Card with owner-gated `Action.Execute` controls
  (Pause, Resume, Restart Gateway, Open Diagnostics), wired proactive Teams
  alert cards on system alert transitions (10-minute cooldown), added
  owner-only `POST /api/v1/system/restart`, `POST /api/v1/system/restart-gateway`,
  and redacted `GET /api/v1/system/logs` (200-entry ring buffer), and surfaced
  pending staged restores, lifecycle controls, and redacted logs in
  `DiagnosticsView`.
- **Local CLI, Atomic Deployer & macOS Companion:** Added unified
  `scripts/hermes365-cli.mjs` (`pnpm hermes365`, `install-cli` shim), atomic
  `scripts/deploy-release.mjs` (`~/.hermes365/releases` + `current` symlink +
  `/readyz` auto-rollback + `--rollback`), loopback `POST /local/system/:action`,
  and macOS menu bar Pause/Resume/Restart Gateway, Copy Public URL, and log
  level filtering.

## 0.4.0 — 2026-12-20

- **Microsoft Work IQ (GA June 2026):** Added `WorkIQClient` (MCP JSON-RPC 2.0
  with all 10+ generic tools, REST `/rest/conversations` multi-turn chat, and
  A2A agent-card discovery + delegation), fail-closed `x-workiq-token` JWT
  binding (`api://workiq.svc.cloud.microsoft/WorkIQAgent.Ask`), confirmation +
  owner gates on mutation tools, 8 `/api/v1/workiq/*` routes, and CSP updates.
- **Expanded Microsoft Graph & Copilot APIs:** Added Microsoft Search
  (`/search/query`), Outlook inbox triage + draft-only reply creation + rich
  HTML/CC/BCC/attachments on drafts, Calendar `findMeetingTimes`/`getSchedule`
  + confirmation-gated event creation, Planner full read + `plannerTaskDetails`
  (description/checklist/references), SharePoint resumable upload sessions,
  format conversion, version history & Lists, Microsoft To Do, People/Org/
  Presence/Insights, OneNote, Teams channel/chat context, Graph `$batch` &
  Delta queries, and Copilot Graph APIs (`/copilot/retrieval`,
  `/copilot/search`, `/copilot/conversations`, `/aiInsights`, Connectors).
- **Teams Bot Streaming, Universal Actions, Extensions & Manifest v1.25:**
  Implemented native Bot Connector progressive streaming (`informative` →
  `streaming` → `final`) with `AIGeneratedContent` label, Schema.org inline
  citations, and native thumbs feedback loop (`message/submitAction`); Adaptive
  Card Universal Actions (`Action.Execute` + `refresh`), Loop-compatible
  unfurled cards with Stage View, `CodeBlock` diff cards, `searchHermes` Search
  Message Extension, Link Unfurling (`composeExtension/queryLink`), meeting
  side-panel/stage scopes, and 6 typed Activity Feed notification types with
  presence-aware deferral for non-urgent events.
- **Graph Webhooks, Meetings Pipeline & Entra Agent ID:** Added SQLite
  migration v18 (`graph_subscriptions`, `bot_feedback`), constant-time
  `clientState`-verified Graph webhook ingress + delta sync + 10-minute
  auto-renewal, Teams meeting transcript & Copilot AI Insights → Hermes
  Kanban/Decisions extraction pipeline, and `EntraAgentIdentityClient`
  (`fmi_path` autonomous tokens + OAuth 2.0 OBO).
- **Web / Teams Tab UI & OpenAPI Parity:** Added `Work IQ & M365` tab in
  `KnowledgeView`, Work IQ & Entra Agent ID readiness strip in
  `CapabilitiesView`, MSAL `acquireWorkIQToken`, and 100% OpenAPI route parity
  (202 paths).

## 0.3.0 — 2026-12-15

Teams three-tab release: Workspace, Chief of Staff, and Approvals deep-link
tabs (manifest v0.3.0, sideload package in `releases/hermes365-teams-app.zip`);
Kanban board admin completion (diagnostics, dispatch, repair, GC,
rename/archive/export/import, default workdir, task reassign with reclaim);
full API wiring (109/109 client methods, OpenAPI parity — 120 paths / 135
operations at last recount, guarded by a method-level parity test);
SharePoint folder browsing e2e coverage.

## 0.2.0 — 2026-12-15

Design system rounds 1-22 (scorecard ≈8.8/10, independently reviewer-converged):
Fluent UI v9 editorial system in Microsoft-default Segoe UI throughout,
single-column Home with waiting queue and compact agent presence, Teams tab
mode, ultrawide-responsive pages at every width, collapsible Kanban cards,
Comfortable/Compact density toggle, command-palette recents, live-region
announcements with measured focus management, Graph people-picker for RBAC
grants, Brotli compression with async boot pre-warm, TeamsJS framed-context
gate; macOS companion safety pass (two-step confirms for approvals/service/
secrets, recoverable service start, honest loading/unknown states,
accessibility labels, pending-count badge).

## 0.1.0-dev — 2026-12-15

- Knowledge & Microsoft 365 deep dive: SharePoint folder browsing with
  breadcrumbs, decision deletion (two-step confirm), calendar native-shape
  normalization and 30-day `calendarView` window with truncation surfacing,
  Outlook draft web links, owner-gated M365 writes in UI, and live fixes for
  Graph token audience (`aud` GUID form) binding, per-route `scp` scope
  enforcement, and 429 GET retries.
- Kanban completion: structured `--json` task list/detail (body, priority,
  parents/children, comments, runs, events), rich creation (parents, triage,
  workspace, goal mode), Move-to transitions, batch complete/archive,
  attachments with secret-file denylist, worker log/context viewers, notify
  subscriptions, board diagnostics/dispatch/repair, board
  create/bind/rename/archive, assignee filter, per-column render caps; fixes
  for icon-prefixed task IDs corrupting every per-task action and a
  route-ordering shadowing bug that broke all specific task actions.
- Hardening & telemetry wave: provider→model dropdowns everywhere
  (no free-text model entry, delisted-current preservation), server-side
  session content search across all sessions, per-run token-usage ledger
  (migration v13) with per-project attribution in health/metrics, atomic
  backups, unhandled-rejection counter + alert, keyed TTL discovery caches,
  `/privacy` and `/terms` documents for the Teams manifest, ActivityFire
  per-recipient retries, Docker corepack pinning, CycloneDX SBOM generation
  in CI, god-file splits (Hermes CLI bridge, Kanban routes), macOS poll
  backoff and deferred Keychain reads.

## 0.1.0 — December 2026

Initial release: Teams personal and channel tabs, bot, Adaptive Card
approvals, message extensions, Chief of Staff selection, session history,
skills, memory and artifacts browser, Kanban task drawer, M365 panels,
macOS companion, Windows tray script.
