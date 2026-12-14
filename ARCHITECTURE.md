# Hermes 365 — System Architecture

**Version:** 0.1.0 (Phases 0 through 6 implemented and verified)  
**Target Runtime:** macOS 14+ and Windows 11 (local-first) + Microsoft Teams (Desktop, Web, Mobile)  
**Upstream Runtime:** Stock `Hermes Agent` (`>= v0.23.1`, zero-fork)

---

## 1. Architectural Principles

1. **Microsoft Teams is the Collaboration Surface, Not the Runtime:** All autonomous execution, skills, persistent memory, Git worktrees, and local tooling remain on the user's Mac inside the existing Hermes Agent installation.
2. **Zero-Fork Hermes Integration:** Never modify Hermes core. Communicate strictly via Hermes v0.23.1's documented HTTP/SSE gateway API (`/p/{profile}/...`), native CLI interfaces (`hermes kanban`, `hermes project`, `hermes worktree`), and an optional thin plugin (`plugins/hermes365`) for gap-bridging.
3. **Zero Paid Cloud Hosting or AI Licensing:** Run 100% locally on macOS behind **Tailscale Funnel** (`https://<node>.<tailnet>.ts.net`, primary) or optional Cloudflare Tunnel / Microsoft Dev Tunnels, paired with a free Azure Bot F0 registration (`$0/mo`) and single-tenant Entra ID app registration.
4. **Hybrid Teams UX:** Native Teams Bot handles Chief of Staff chat, `@mentions`, Adaptive Card approvals, proactive notifications, and concise summaries; the shared Fluent UI v9 React app (Teams Personal/Channel Tab + standalone web) handles streaming conversations, multi-agent discussions, Kanban boards, and execution inspection.
5. **Defense in Depth:** Treat the integration service as a privileged gateway to local files and terminal-capable agents. Enforce single-tenant + single-owner Entra ID allowlisting by default, isolated Git worktrees for all modifying tasks, and server-verified approval gates.

---

## 2. High-Level System Topology

```mermaid
flowchart TB
    subgraph M365["Microsoft 365 & Teams Clients (Desktop / Web / Mobile)"]
        TeamsChat["Teams Bot Conversations<br/>(1:1, Group, Channel, Adaptive Cards)"]
        TeamsTab["Teams Personal & Channel Tabs<br/>(Fluent UI v9 + TeamsJS + MSAL NAA)"]
        MsgExt["Teams Message Extensions"]
        Graph["Microsoft Graph API<br/>(SharePoint, Planner, Outlook/Calendar)"]
        Entra["Microsoft Entra ID<br/>(Single-Tenant Auth + JWKS)"]
    end

    subgraph Edge["Zero-Cost Stable HTTPS Edge"]
        BotReg["Azure Bot Service (F0 Free)<br/>Registration Only"]
        Tunnel["Tailscale Funnel (*.ts.net)<br/>(or Cloudflare / Dev Tunnel)"]
    end

    subgraph Mac["Local Mac (Source of Truth)"]
        subgraph Service["Hermes 365 Integration Service (Node.js / TypeScript)"]
            BotIngress["Bot Endpoint<br/>POST /api/messages<br/>(Bot JWT Verified)"]
            ApiIngress["App API & SSE/WS<br/>/api/v1/*<br/>(Entra JWT + Owner Allowlist)"]
            CoreOrch["Project Router, Discussion Manager,<br/>Approval Broker & M365 Sync"]
            SQLite["Hermes 365 SQLite<br/>(Projects, Bindings, Approvals, Audit)"]
        end

        subgraph Hermes["Existing Hermes Agent v0.23.1 (Loopback Only)"]
            Gateway["Converged Host Gateway<br/>(/p/{profile}/v1/runs, /api/sessions, /api/jobs)"]
            Profiles["~80 Existing Profiles<br/>(chief-of-staff + Specialists)"]
            Kanban["Native Hermes Kanban & Projects<br/>(kanban.db, projects.db)"]
            Worktrees["Isolated Git Worktrees<br/>(Per-Task Branches)"]
        end

        MacApp["Native macOS Menu Bar Companion<br/>(SwiftUI / Keychain / launchd)"]
    end

    TeamsChat --> BotReg --> Tunnel --> BotIngress
    MsgExt --> BotReg
    TeamsTab --> Tunnel --> ApiIngress
    TeamsTab <--> Entra
    ApiIngress -.->|Verify JWT/JWKS| Entra
    CoreOrch <-->|Least-Privilege Graph| Graph
    BotIngress --> CoreOrch
    ApiIngress --> CoreOrch
    CoreOrch <--> SQLite
    CoreOrch <-->|API_SERVER_KEY (Loopback)| Gateway
    Gateway --> Profiles
    CoreOrch <-->|CLI / Plugin Bridge| Kanban
    Profiles --> Worktrees
    MacApp <-->|Local IPC / Health| Service
```

---

## 3. Endpoint Separation & Ingress Boundary

The integration service exposes strictly minimal public routes through the tunnel and **never** proxies the raw Hermes gateway port, SQLite database, or terminal endpoints:

| Route Prefix | Audience | Authentication | Rate & Size Limits |
|---|---|---|---|
| `POST /api/messages` | Azure Bot Service (Teams Bot & Message Extensions) | Bot Framework JWT signature + `aud`/`iss`/`tid` validation via `@microsoft/teams.apps` + Tenant/Owner AAD Object ID allowlist | Strict body limit (1 MB), replay/activity-ID deduplication, per-conversation rate limit |
| `GET /app/*` | Teams Tab iframe & Standalone Web SPA | Static assets with strict CSP (`frame-ancestors https://teams.microsoft.com https://*.teams.microsoft.com https://*.cloud.microsoft`) | Read-only static bundle |
| `/api/v1/*` & `/api/v1/stream` | Authenticated Teams Tab & Standalone Web SPA | Entra ID Bearer JWT (NAA / MSAL) verified locally against Entra JWKS + strict `tid` & `oid` allowlist | JSON schema validation (Zod), CSRF/Origin checks, per-user rate limits |
| `GET /healthz` | Local diagnostics & tunnel probe | Returns minimal `{ "status": "ok" }` (no internal metadata, versions, or paths) | Publicly safe |
| `GET /local/diagnostics` | **Loopback (`127.0.0.1`) only** (macOS companion) | Local Unix socket or loopback + Keychain-stored local token | Never exposed on tunnel |

---

## 4. Hermes Integration Layer (`packages/hermes-client`)

To guarantee zero core modifications and resilience across Hermes upgrades, all Hermes interaction flows through a versioned client package:

1. **Profile Discovery:** Read-only scanner inspects `~/.hermes/profiles/*/profile.yaml` and `config.yaml` (strictly excluding `.env`, `auth.json`, and `vault/`), enriching each profile with `GET /p/{profile}/v1/capabilities`, `/v1/models`, and `/v1/skills`. Preserves existing `ui_meta.hermes-bots` grouping (`sectionName`, `title`).
2. **Asynchronous Run Lifecycle:**
   - Inbound Teams messages are acknowledged immediately (< 2s) to satisfy Teams' 15-second webhook timeout.
   - Integration service starts an idempotent run via `POST /p/{profile}/v1/runs` with `X-Hermes-Session-Key: h365:<projectId>:<conversationId>` and `Idempotency-Key: <activityId>`.
   - Background worker subscribes to `GET /p/{profile}/v1/runs/{run_id}/events` (SSE), forwarding live deltas to connected Teams Tab clients via SSE/WebSocket and dispatching concise proactive Teams messages or Adaptive Cards on completion, clarification requests, or approval gates.
3. **Approvals & Clarifications:**
   - When Hermes emits an approval or clarification event, the Approval Broker persists an `approval_requests` row in SQLite, pushes an Adaptive Card to Teams, emits a real-time event to the Tab Approval Center, and triggers a native macOS notification (Phase 5).
   - Approving or denying from **any** surface verifies caller authorization + idempotency, forwards to `POST /p/{profile}/v1/runs/{run_id}/approval` (or `/clarify`), and updates all other surfaces so stale cards are disabled.
4. **Kanban & Projects Bridge:**
   - Uses `hermes kanban` and `hermes project` CLI commands (with structured JSON output where supported, or a thin `plugins/hermes365` plugin) rather than direct SQLite writes to Hermes's internal `kanban.db` / `projects.db`.
5. **Capability Negotiation:** Probed at boot and on reconnect; unsupported endpoints cleanly disable dependent UI controls.

---

## 5. Multi-Project & Multi-Agent Collaboration Architecture

### 5.1 Project Context Resolution
Every incoming request must resolve to an explicit, authorized `ProjectContext`:
- **Channel Tab / Channel Bot Message:** Resolved via `teams_channel_id` → `projects.teams_channel_id` mapping in Hermes 365 SQLite.
- **Personal App / Chief of Staff:** Operates at Organization scope (can view portfolio, propose projects, or dispatch into a named project after explicit routing).
- **Isolation Guarantees:**
  - Every Hermes run carries project-scoped session keys and working-directory boundaries.
  - Modifying tasks always execute inside isolated Git worktrees (`hermes project bind-board` + `hermes worktree` conventions), never mutating the user's primary working checkout.
  - SharePoint/Graph calls are restricted to the project's bound `siteId` / `driveId`.

### 5.2 Three Collaboration Modes
1. **Discussion Mode:** Managed by `DiscussionOrchestrator` in `services/integration`. Invites selected existing profiles into a structured discussion room (using `/v1/room-members/*` where available, or bounded sequential/parallel turns via `/p/{profile}/v1/runs`). Enforces max turns, loop protection (agent output never auto-triggers unbounded bot webhooks), and renders live in the Teams Tab with a concise summary + decision Adaptive Card posted to the Teams channel.
2. **Execution Mode:** Converts approved objectives into native Hermes Kanban tasks (`hermes kanban create` / `swarm` / `link` / `request-review`). Supports dependencies, parallel workers, review gates, and human approval checkpoints.
3. **Autonomous Mode:** Uses native `/p/{profile}/api/jobs` and `hermes cron` with per-project concurrency caps, execution budgets, and emergency-stop integration (`hermes pause` / `hermes resume`).

---

## 6. Knowledge & Memory Boundaries

| Knowledge Level | Authoritative Source | Write Policy |
|---|---|---|
| **Organization** | Approved shared policies & Chief of Staff briefs | Owner-approved updates |
| **Project** | Bound SharePoint document library + Git repository | Read-only by default; SharePoint writes & Git merges require approval |
| **Agent** | Existing Hermes profile memory (`~/.hermes/profiles/<slug>/memories/`) | Managed solely by Hermes |
| **Execution** | Hermes sessions (`state.db`) & Kanban (`kanban.db`) | Managed by Hermes; read via API/CLI |
| **Integration** | Hermes 365 local SQLite (`~/.hermes365/hermes365.db`) | Project bindings, Teams conversation references, approvals, audit log |
| **Communication** | Microsoft Teams channels & chats | Summaries, decisions, approvals, deep links (no chain-of-thought or secrets) |

---

## 7. Microsoft 365 Integration & Auth Separation

1. **Interactive Tab / Web Operations (User-Delegated via MSAL NAA):**
   - `@azure/msal-browser` + `@microsoft/teams-js` acquires scoped tokens directly inside Teams (Nested App Authentication) and in standalone browsers.
   - Used for user-initiated SharePoint browsing, Planner milestone push, and Outlook/Calendar context + draft creation.
2. **Bot Messaging Identity (Azure Bot F0):**
   - Used strictly for receiving Teams activities and sending proactive notifications/Adaptive Cards via stored `ConversationReference` records.
3. **Autonomous Background Operations:**
   - Never assume delegated user tokens remain valid indefinitely. If a background agent requires Graph access and no valid delegated token or explicitly consented app permission (`Sites.Selected`) is available, the task pauses cleanly and notifies the owner to re-authenticate or approve.

---

## 8. Monorepo Layout

```text
hermes365/
├── apps/
│   ├── web/                 # Shared React 19 + Fluent UI v9 SPA (Teams Tab + Standalone Web)
│   ├── teams/               # Teams App Manifest v1.19 (GA), icons, packaging scripts
│   └── macos/               # Phase 5: Native SwiftUI/AppKit menu bar companion (SwiftPM)
├── services/
│   └── integration/         # Node.js + TypeScript local integration service (Bot + API + SSE)
├── packages/
│   ├── contracts/           # Shared Zod schemas, OpenAPI spec, capability & event types
│   ├── hermes-client/       # Versioned Hermes v0.23.1 HTTP/SSE/CLI adapter + profile scanner
│   ├── teams-adapter/       # @microsoft/teams.apps bot handlers, Adaptive Cards, message extensions
│   ├── microsoft-graph/     # Least-privilege SharePoint, Planner, Outlook/Calendar client
│   ├── project-management/  # Project registry, provisioning, Git worktree isolation, Kanban bridge
│   ├── auth/                # Entra ID JWT/JWKS verifier, owner allowlist, RBAC, approval policy
│   ├── persistence/         # SQLite (WAL mode) schema, migrations, backup/restore, audit log
│   ├── observability/       # Structured Pino logging, metrics, health/readiness probes
│   └── ui/                  # Shared Fluent UI v9 design tokens, components, motion primitives
├── plugins/
│   └── hermes365/           # Optional thin Python Hermes plugin for any v0.23.1 API gaps
├── infrastructure/
│   ├── tailscale/           # Primary: Tailscale Funnel setup scripts (macOS/Linux .sh + Windows .ps1)
│   ├── cloudflare/          # Optional: Cloudflare Named Tunnel templates
│   ├── launchd/             # macOS LaunchAgent plists for background lifecycle
│   ├── windows/             # Windows Scheduled Task installer (PowerShell)
│   └── docker/              # Optional containerized deployment of integration service
├── scripts/                 # Automated setup, manifest validation, tenant helper scripts
├── docs/                    # Phase 0 deliverables, ADRs, setup guides, API docs
├── ARCHITECTURE.md
├── DESIGN.md
├── SECURITY.md
├── FEATURES.md
├── ROADMAP.md
├── AGENTS.md
└── README.md
```

---

## 9. Reliability, Recovery & Observability

- **Durable Idempotency:** Every Teams activity ID and card action ID is deduplicated in SQLite; Hermes runs use `Idempotency-Key`.
- **Mac Sleep & Tunnel Recovery:** Integration service monitors Hermes gateway health and tunnel reachability independently. On wake/reconnect, active runs are reconciled via `GET /v1/runs/{run_id}` and pending approvals are re-synced. When offline, Teams receives an explicit unavailable state rather than silent drops or fabricated progress.
- **Honest Observability:** Metrics clearly tag each value as `measured` (from Hermes/SQLite), `estimated` (e.g., inference cost calculated from model pricing tables), or `unavailable`.
