# Hermes 365 — Validated Capability Inventory & Environment Audit

**Audit Date:** 2026-12-14  
**Validated Against:** Live local macOS environment (`Hermes Agent v0.23.1 (2026.9.24) · upstream 3b421578`), official Microsoft Teams SDK (`@microsoft/teams.apps@2.3.0`), and Teams App Manifest Schema `v1.31`.

---

## 1. Local Environment Snapshot (Read-Only Verified)

| Component | Observed Value | Notes |
|---|---|---|
| **Hermes Agent** | `v0.23.1 (2026.9.24)` (`git` install) | `~/.hermes/hermes-agent` (Python `3.14.9`) |
| **Hermes Gateway** | Running (`PID 54500`, converged single-host gateway) | Serves `default` + ~80 specialist profiles simultaneously; `Platforms: none configured` |
| **Existing Profiles** | ~80 profiles in `~/.hermes/profiles/` | Includes `chief-of-staff` (with `profile.yaml` `ui_meta.hermes-bots` grouping), `architecture-writer`, `desktop-ux-engineer`, `graph-pnp-automation-engineer`, `hanterill-lead`, `hanterill-qa-engineer`, `inbox-intelligence`, `calendar-planner`, etc. |
| **Existing Projects** | 6 projects in `~/.hermes/projects.db` | `hanterill`, `access-webpart`, `sharepoint-news-webpart`, `react-userproviosningcenter`, `hanterill-engineering`, `react-world-offices` |
| **Existing Kanban Board** | `default` ("Hanterill board") in `~/.hermes/kanban.db` | `done=111`, `todo=9`, `blocked=5`, `scheduled=3` |
| **Installed Plugins** | 11 plugins in `~/.hermes/plugins/` | Includes `hermes-teammates` (`v1.1.0`, MIT), `hermes-memory-ui`, `memory-wiki`, `quota`, `superpowers`, `openviking`, `hindsight`, `rea`, `homeassistant`, `orca-status`, `better-session-appearance` |
| **Node.js / npm** | Node `v26.8.1`, npm `11.19.0` | `pnpm` and `corepack` not yet installed (install via `npm i -g pnpm` or Homebrew during Phase 1) |
| **Swift** | `/usr/bin/swift` present | SwiftPM available for Phase 5 macOS companion |
| **Cloud / CLI Tooling** | `az` (Azure CLI), `gh` (GitHub CLI) installed | `tailscale` and `cloudflared` CLIs not yet on PATH (Tailscale Funnel is the locked primary tunnel provider) |

---

## 2. Verified Hermes v0.23.1 Programmatic Surfaces

Inspection of `~/.hermes/hermes-agent/gateway/platforms/api_server.py`, `api_server_runs.py`, `api_server_room_grants.py`, and CLI subcommands confirms the following **real, non-speculative** interfaces:

### 2.1 Gateway HTTP/SSE API (`api_server.py`)
Every route below is registered both at root (`/path`) and multiplexed per profile at **`/p/{profile}/path`**:
- **Health & Discovery:** `GET /health`, `GET /health/detailed`, `GET /v1/capabilities`, `GET /v1/models`, `GET /api/model/options`, `GET /v1/skills`, `GET /v1/toolsets`
- **Sessions & Streaming:** `GET/POST/PATCH/DELETE /api/sessions`, `GET /api/sessions/{session_id}/messages`, `POST /api/sessions/{session_id}/fork`, `POST /api/sessions/{session_id}/chat`, `POST /api/sessions/{session_id}/chat/stream` (SSE), `POST /api/sessions/{session_id}/model`, `POST /v1/chat/completions`, `POST /v1/responses`
- **Durable Conversation Mapping:** `X-Hermes-Session-Key` header binds external conversation IDs (e.g., Teams chat/channel thread IDs) to reset-fenced Hermes sessions.
- **Asynchronous Runs, Approvals & Live Steering (`api_server_runs.py`):**
  - `POST /v1/runs` (with durable run idempotency store)
  - `GET /v1/runs/{run_id}`
  - `GET /v1/runs/{run_id}/events` (SSE event stream)
  - `POST /v1/runs/{run_id}/approval` (approve/deny interactive tool execution)
  - `POST /v1/runs/{run_id}/clarify` (respond to agent clarifying questions)
  - `POST /v1/runs/{run_id}/steer` (inject live steering into an active run)
  - `POST /v1/runs/{run_id}/stop` (cancel active run)
- **Multi-Agent Room Grants (`api_server_room_grants.py`):**
  - `POST /v1/room-members/invitations`, `GET /v1/room-members/capabilities`, `POST /v1/room-members/grants/refresh`, `POST /v1/room-members/grants/revoke`, `POST /v1/room-members/runs/close`
- **Scheduled Jobs:** `GET/POST/PATCH/DELETE /api/jobs`, plus `/pause`, `/resume`, `/run`
- **Security Startup Guard:** Fails closed unless `API_SERVER_KEY` is configured and passes `has_usable_secret(..., min_length=16)`.

### 2.2 Native CLI & Local Runtime Interfaces
- **Kanban (`hermes kanban`):** Full SQLite-backed multi-profile task board (`boards`, `create`, `swarm`, `list`, `show`, `assign`, `reassign`, `set-model`, `link`/`unlink`, `block`/`unblock`, `schedule`, `request-review`/`request-changes`/`reopen-review`, `complete`, `comment`, `attach`, `runs`, `stats`, `tail`, `watch`, `notify-subscribe`, `specify`, `decompose`). Dispatcher runs natively inside `hermes gateway`.
- **Projects (`hermes project`):** Multi-folder workspaces (`create`, `list`, `show`, `add-folder`, `remove-folder`, `bind-board`) with deterministic Git worktree + branch convention when bound to a Kanban board.
- **Worktrees (`hermes worktree`):** Audit and reclaim accumulated Git worktrees and merged branches.
- **Emergency Stop:** `hermes pause` / `hermes resume` pauses cron/kanban dispatch and new gateway turns globally.
- **Local WebSocket Attach:** `hermes gateway attach` issues a WebSocket URL + single-use session ticket.
- **Profile Metadata (`~/.hermes/profiles/<slug>/profile.yaml` & `config.yaml`):** Exposes `description`, `ui_meta.hermes-bots` (`title`, `sectionId`, `sectionName`), model config, skills, and memories without touching secrets (`.env` / `auth.json` are never read by Hermes 365).

---

## 3. Feature Capability Matrix

| Capability | Classification | Source / Mechanism | Implementation Notes |
|---|---|---|---|
| **Agent profile discovery & metadata** | **Integration Adapter** | Read-only scan of `~/.hermes/profiles/*/profile.yaml` + `GET /p/{profile}/v1/capabilities`, `/v1/models`, `/v1/skills` | Never read `.env` or `auth.json`; preserve all ~80 existing profiles untouched. |
| **1:1 & project agent conversations** | **Native Hermes** | `POST /p/{profile}/api/sessions/{id}/chat/stream` + `X-Hermes-Session-Key` | Durable conversation-to-session mapping in Hermes 365 SQLite + Hermes header. |
| **Async runs, streaming events, cancel** | **Native Hermes** | `POST /p/{profile}/v1/runs`, `GET /v1/runs/{id}/events`, `POST /v1/runs/{id}/stop` | Matches Teams async requirement (acknowledge Teams within 15s, stream to Tab + proactive bot updates). |
| **Interactive tool approvals & clarifications** | **Native Hermes + Adapter** | `POST /p/{profile}/v1/runs/{id}/approval` & `/clarify` | Integration service surfaces approval events to Teams Adaptive Cards, Tab Approval Center, and macOS notifications; validates caller auth before forwarding. |
| **Live execution steering** | **Native Hermes** | `POST /p/{profile}/v1/runs/{id}/steer` | Exposed in Teams Tab Execution Inspector and bot replies. |
| **Kanban board & task dependencies** | **Native Hermes + Adapter** | `hermes kanban` CLI / thin `plugins/hermes365` bridge over `kanban.db` | Prefer CLI/plugin bridge; do not mutate `kanban.db` directly from Node. |
| **Multi-agent parallel execution (Swarms)** | **Native Hermes + Existing Plugin** | `hermes kanban swarm` + `hermes-teammates` v1.1.0 plugin | Native workers → verifier → synthesizer graph; reuse existing `hermes-teammates` where configured. |
| **Multi-agent Discussion Mode** | **Custom Development (Integration Service + Room Grants)** | Orchestrated turn-manager in Integration Service calling `/p/{profile}/v1/runs` + `/v1/room-members/*` | Bounded turn budget, loop protection, and shared context window; rendered live in Teams Tab with concise summary posted to Teams channel. |
| **Project workspaces & Git worktree isolation** | **Native Hermes + Adapter** | `hermes project` + `bind-board` + `hermes worktree` | Enforces locked Decision #6: modifying tasks always run in isolated Git worktrees. |
| **Scheduled tasks / Autonomous mode** | **Native Hermes** | `/p/{profile}/api/jobs` + `hermes cron` + `hermes pause`/`resume` | Integration service enforces execution budgets, concurrency caps, and proactive Teams status delivery. |
| **Microsoft Teams Bot, Tabs, Message Extensions, Adaptive Cards** | **Custom Development** | `@microsoft/teams.apps@2.3.0`, `@microsoft/teams.cards`, `@microsoft/teams-js`, Teams Manifest `v1.31` | No built-in Teams adapter exists in Hermes v0.23.1; built cleanly in `services/integration` + `apps/teams` + `apps/web`. |
| **Entra ID SSO (Nested App Auth) & Graph** | **Custom Development** | `@azure/msal-browser` (NAA) + `@microsoft/teams-js` + `@microsoft/microsoft-graph-client` | Single-tenant, single-owner allowlist by default; `Sites.Selected` for SharePoint, one-way Planner push, draft-only Outlook/Calendar. |
| **Remote HTTPS connectivity** | **Custom Development / Infra** | **Tailscale Funnel** (primary) behind `TunnelProvider` abstraction + optional Cloudflare Tunnel / Dev Tunnels | Stable `*.ts.net` TLS URL with zero domain cost; never exposes raw Hermes gateway port. |
| **macOS menu bar companion** | **Custom Development** | Native SwiftUI/AppKit (SwiftPM), Keychain, `launchd`, UserNotifications | Phase 5; core integration service remains 100% functional without companion open. |
| **Microsoft Agent 365 / Copilot Studio identities** | **Unsupported / Explicitly Excluded (v1)** | N/A (requires paid M365 Agent 365 / E7 licensing) | Auth layer designed with clean identity abstraction so optional future Agent 365 support can plug in later without refactoring. |

---

## 4. Capability Negotiation Contract

Because Hermes Agent evolves rapidly, `packages/hermes-client` will query `GET /v1/capabilities` and `GET /health/detailed` at startup and on reconnect, caching a `HermesCapabilities` descriptor:
- `runsApi: boolean` (`/v1/runs`, `/approval`, `/clarify`, `/steer`)
- `profileMultiplexing: boolean` (`/p/{profile}/...`)
- `roomGrants: boolean` (`/v1/room-members/*`)
- `kanbanCli: boolean` (`hermes kanban`)
- `projectsCli: boolean` (`hermes project`)
- `jobsApi: boolean` (`/api/jobs`)
- `teammatesPlugin: boolean` (`hermes-teammates` installed)

Any UI view or bot command whose required capability is `false` degrades gracefully with a clear diagnostic badge rather than throwing runtime errors.
