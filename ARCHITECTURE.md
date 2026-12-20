# Hermes 365: System Architecture

**Version:** 0.4.0 (single source: root `package.json`; reported version is `SERVICE_VERSION` in `@hermes365/contracts`, parity-tested).
**Target Runtime:** macOS 14+ and Windows 11 (local-first) + Microsoft Teams (Desktop, Web, Mobile).  
**Upstream Runtime:** Stock `Hermes Agent` (`>= v0.23.1`, zero-fork).

---

## 1. Architectural principles

1. **Microsoft Teams is the Collaboration Surface, Not the Runtime:** All autonomous execution remains on the user's Mac inside the existing Hermes Agent installation. Skills, persistent memory, Git worktrees, and local tooling remain there too.
2. **Zero-Fork Hermes Integration:** Never modify Hermes core. Communicate strictly via Hermes v0.23.1's documented HTTP/SSE gateway API (`/p/{profile}/...`). Use native CLI interfaces (`hermes kanban`, `hermes project`, and `hermes worktree`). Use an optional thin plugin (`plugins/hermes365`) for gap-bridging.
3. **Zero Paid Cloud Hosting or AI Licensing:** Run 100% locally on macOS behind **Tailscale Funnel** (`https://<node>.<tailnet>.ts.net`, primary). Cloudflare Tunnel and Microsoft Dev Tunnels are optional alternatives. Pair that setup with a free Azure Bot F0 registration (`$0/mo`). Use a single-tenant Entra ID app registration.
4. **Hybrid Teams UX:** Native Teams Bot handles Chief of Staff chat, `@mentions`, Adaptive Card approvals, proactive notifications, and concise summaries. The shared Fluent UI v9 React app (Teams Personal/Channel Tab + standalone web) handles streaming conversations, multi-agent discussions, Kanban boards, and execution inspection.
5. **Defense in Depth:** Treat the integration service as a privileged gateway to local files and terminal-capable agents. Enforce single-tenant and single-owner Entra ID allowlisting by default. Use isolated Git worktrees for all modifying tasks. Enforce server-verified approval gates.

---

## 2. High-level system topology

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

## 3. Endpoint separation & ingress boundary

The integration service exposes strictly minimal public routes through the tunnel. It never proxies the raw Hermes gateway port, SQLite database, or terminal endpoints.

| Route Prefix | Audience | Authentication | Rate & Size Limits |
|---|---|---|---|
| `POST /api/messages` | Azure Bot Service (Teams Bot & Message Extensions) | Bot Framework JWT signature + `aud`/`iss`/`tid` validation via `jose` against the Bot Framework JWKS + Tenant/Owner AAD Object ID allowlist | Strict body limit (1 MB), replay/activity-ID deduplication, per-conversation rate limit |
| `GET /app/*` | Teams Tab iframe & Standalone Web SPA | Static assets with strict CSP (`frame-ancestors https://teams.microsoft.com https://*.teams.microsoft.com https://*.cloud.microsoft`) | Read-only static bundle |
| `/api/v1/*` & `/api/v1/stream` | Authenticated Teams Tab & Standalone Web SPA | Entra ID Bearer JWT (NAA / MSAL) verified locally against Entra JWKS + strict `tid` & `oid` allowlist | JSON schema validation (Zod), browser-Origin allowlist, per-IP + per-OID rate limits |
| `GET /healthz` | Local diagnostics & tunnel probe | Returns minimal `{ "status": "ok" }` (no internal metadata, versions, or paths) | Publicly safe |
| `GET /readyz` | Readiness probe | Tokenless booleans only (`status`, `hermesReachable`, `dbIntegrityOk`); 503 when Hermes is unreachable or DB integrity fails | Publicly safe |
| `GET /api/v1/system/metrics` | Operator monitoring | Entra owner role | Point-in-time snapshot (uptime, active/pending counts, DB integrity, token usage, backup generations) plus threshold `alerts`: `db_integrity_failed`, `no_scheduled_backup`, `stale_scheduled_backup` (>48h), `dead_lettered_approvals`, `kanban_watcher_failing` |
| `GET /local/diagnostics` | **Loopback (`127.0.0.1`) only** (macOS companion) | Loopback bind + Bearer local diag token (env `HERMES365_LOCAL_DIAG_TOKEN` or generated `~/.hermes365/local-diag-token`, 0600; companion reads Keychain or that file) | Never exposed on tunnel |

---

## 4. Hermes integration layer (`packages/hermes-client`)

To guarantee zero core modifications and resilience across Hermes upgrades, all Hermes interaction flows through a versioned client package.

1. **Profile Discovery:** Read-only scanner inspects `~/.hermes/profiles/*/profile.yaml` and `config.yaml`. It strictly excludes `.env`, `auth.json`, and `vault/`. It enriches each profile with `GET /p/{profile}/v1/capabilities`, `/v1/models`, and `/v1/skills`. It preserves existing `ui_meta.hermes-bots` grouping (`sectionName`, `title`).
2. **Asynchronous Run Lifecycle:**
   - Inbound Teams messages are acknowledged immediately (< 2s) to satisfy Teams' 15-second webhook timeout.
   - Integration service starts an idempotent run via `POST /p/{profile}/v1/runs` with `X-Hermes-Session-Key: h365:<projectId>:<conversationId>` and `Idempotency-Key: <activityId>`.
   - A background worker subscribes to `GET /p/{profile}/v1/runs/{run_id}/events` (SSE). It forwards live deltas to connected Teams Tab clients via SSE/WebSocket. It also dispatches concise proactive Teams messages or Adaptive Cards on completion, clarification requests, or approval gates.
3. **Approvals & Clarifications:**
   - When Hermes emits an approval or clarification event, the Approval Broker persists an `approval_requests` row in SQLite. It pushes an Adaptive Card to Teams. It emits a real-time event to the Tab Approval Center. It also triggers a native macOS notification.
   - Approving or denying from any surface verifies caller authorization and idempotency. It forwards the decision to `POST /p/{profile}/v1/runs/{run_id}/approval` (or `/clarify`). It updates all other surfaces so stale cards are disabled.
4. **Kanban & Projects Bridge:**
   - It uses `hermes kanban` and `hermes project` CLI commands. It uses structured JSON output where supported. Otherwise, it uses a thin `plugins/hermes365` plugin. It avoids direct SQLite writes to Hermes's internal `kanban.db` and `projects.db`.
5. **Capability Negotiation:** Probed at boot and on reconnect; unsupported endpoints cleanly disable dependent UI controls.

---

## 5. Multi-project & multi-agent collaboration architecture

### 5.1 Project context resolution
Every incoming request must resolve to an explicit, authorized `ProjectContext`.
- **Channel Tab / Channel Bot Message:** Resolved via `teams_channel_id` → `projects.teams_channel_id` mapping in Hermes 365 SQLite.
- **Personal App / Chief of Staff:** Operates at Organization scope (can view portfolio, propose projects, or dispatch into a named project after explicit routing).
- **Isolation Guarantees:**
  - Every Hermes run carries project-scoped session keys and working-directory boundaries.
  - Modifying tasks always execute inside isolated Git worktrees (`hermes project bind-board` + `hermes worktree` conventions), never mutating the user's primary working checkout.
  - SharePoint/Graph calls are restricted to the project's bound `siteId` / `driveId`.

### 5.2 Three collaboration modes
1. **Discussion Mode:** Managed by `DiscussionOrchestrator` in `services/integration`. Invites selected existing profiles into a structured discussion room (using `/v1/room-members/*` where available, or bounded sequential/parallel turns via `/p/{profile}/v1/runs`). It enforces max turns and loop protection. Agent output never auto-triggers unbounded bot webhooks. It renders live in the Teams Tab. It posts a concise summary and decision Adaptive Card to the Teams channel.
2. **Execution Mode:** Converts approved objectives into native Hermes Kanban tasks (`hermes kanban create` / `swarm` / `link` / `request-review`). Supports dependencies, parallel workers, review gates, and human approval checkpoints.
3. **Autonomous Mode:** Uses native `/p/{profile}/api/jobs` and `hermes cron` with per-project concurrency caps, execution budgets, and emergency-stop integration (`hermes pause` / `hermes resume`).

---

## 6. Knowledge & memory boundaries

| Knowledge Level | Authoritative Source | Write Policy |
|---|---|---|
| **Organization** | Approved shared policies & Chief of Staff briefs | Owner-approved updates |
| **Project** | Bound SharePoint document library + Git repository | Read-only by default; SharePoint writes & Git merges require approval |
| **Agent** | Existing Hermes profile memory (`~/.hermes/profiles/<slug>/memories/`) | Managed solely by Hermes |
| **Execution** | Hermes sessions (`state.db`) & Kanban (`kanban.db`) | Managed by Hermes; read via API/CLI |
| **Integration** | Hermes 365 local SQLite (`~/.hermes365/hermes365.db`) | Project bindings, Teams conversation references, approvals, audit log |
| **Communication** | Microsoft Teams channels & chats | Summaries, decisions, approvals, deep links (no chain-of-thought or secrets) |

---

## 7. Microsoft 365 integration & auth separation

1. **Interactive Tab / Web Operations (User-Delegated via MSAL NAA):**
   - The packages `@azure/msal-browser` and `@microsoft/teams-js` acquire scoped tokens directly inside Teams (Nested App Authentication) and standalone browsers.
   - Covers SharePoint browsing/lists/versions/upload sessions, Microsoft Search (`/search/query`), Planner milestones + task details, Outlook inbox/drafts/reply-drafts, Calendar `calendarView`/`findMeetingTimes`/`getSchedule`/confirmed event creation, Microsoft To Do, People/Org/Presence/Insights, OneNote, Teams channel/chat context, Teams meeting transcripts, and Microsoft 365 Copilot Graph APIs (`/copilot/retrieval`, `/copilot/search`, `/copilot/conversations`, `/aiInsights`, Copilot Connectors).
2. **Optional Microsoft Work IQ Integration (MCP, REST & A2A):**
   - Optional consumption-based integration (`WORKIQ_ENABLED=true`, billed via Copilot Credits independent of per-user Copilot seats) connecting to `https://workiq.svc.cloud.microsoft/mcp`, `/rest/conversations`, and `/a2a/`.
   - Enforces fail-closed `x-workiq-token` JWT signature/OID/audience (`api://workiq.svc.cloud.microsoft`)/scope (`WorkIQAgent.Ask`) binding, `confirmed: true` + owner RBAC on all mutation MCP tools, and `wrapUntrustedExternalContent` framing on all outputs.
3. **Bot Messaging Identity (Azure Bot F0):**
   - Used for receiving Teams activities, progressive streaming responses (`informative` → `streaming` → `final` with `AIGeneratedContent` label, Schema.org citations, and native feedback loop), Adaptive Card Universal Actions (`Action.Execute` + `refresh`), Search Message Extensions (`searchHermes`), Link Unfurling + Loop-ready cards, and proactive notifications via stored `ConversationReference` records.
   - Typed Activity Feed pings (`approvalRequired`, `runCompleted`, `runFailed`, `blockerEscalated`, `discussionDecision`, `taskCreated`) support presence-aware deferral for non-urgent events.
4. **Autonomous Background Operations & Entra Agent ID:**
   - Never assume delegated user tokens remain valid indefinitely. When optional **Microsoft Entra Agent ID** (`ENTRA_AGENT_BLUEPRINT_ID`, `ENTRA_AGENT_IDENTITY_ID`, FIC assertion or secret) is configured, background operations (such as automatic Graph webhook subscription renewal) acquire `fmi_path` autonomous tokens with a distinct agent `sub` identity; interactive multi-agent chains use OAuth 2.0 OBO preserving user `sub` + agent `act` claims. Without Agent ID or a valid delegated token, background Graph tasks pause cleanly.
   - Real-time **Graph Change Notifications (Webhooks)** terminate at `POST /api/graph-webhooks` (verified via constant-time SHA-256 `clientState` hash against SQLite migration v18 `graph_subscriptions`) and pair with `@odata.deltaLink` pull-sync.

---

## 8. Monorepo layout

```text
hermes365/
├── apps/
│   ├── web/                 # Shared React 19 + Fluent UI v9 SPA (Teams Tab + Standalone Web)
│   ├── teams/               # Teams App Manifest v1.25, icons, packaging scripts
│   ├── macos/               # Native SwiftUI/AppKit menu bar companion (SwiftPM)
│   └── setup-ui/            # Loopback-only first-run setup wizard (127.0.0.1, per-launch token)
├── services/
│   └── integration/         # Node.js + TypeScript local integration service (Bot + API + SSE)
├── packages/
│   ├── contracts/           # Shared Zod schemas, hand-maintained OpenAPI registry, capability & event types
│   ├── hermes-client/       # Versioned Hermes v0.23.1 HTTP/SSE/CLI adapter + profile scanner
│   ├── teams-adapter/       # Bot Framework JWT verification (jose/JWKS), Adaptive Cards, message extensions
│   ├── microsoft-graph/     # Least-privilege SharePoint, Planner, Outlook/Calendar client
│   ├── project-management/  # Project registry, provisioning, Git worktree isolation, Kanban bridge
│   ├── auth/                # Entra ID JWT/JWKS verifier, owner allowlist, RBAC, approval policy
│   ├── persistence/         # SQLite (WAL mode) schema, migrations, scheduled hot backups + staged restore (SETUP.md §6), audit log
│   └── ui/                  # Shared Fluent UI v9 design tokens, components, motion primitives
├── plugins/
│   └── hermes365/           # Thin observer plugin (kanban/approval hooks → loopback diag callback; no tools, no credentials; see ADR-0002)
├── infrastructure/
│   ├── tailscale/           # Primary: Tailscale Funnel setup scripts (macOS/Linux .sh + Windows .ps1)
│   ├── cloudflare/          # Optional: Cloudflare Named Tunnel templates
│   ├── launchd/             # macOS LaunchAgent plists for background lifecycle
│   ├── windows/             # Windows Scheduled Task installer (PowerShell)
│   └── docker/              # Optional containerized deployment of integration service
├── scripts/                 # Automated setup, manifest validation, tenant helper scripts
├── docs/                    # ADRs, setup guides, API docs
├── ARCHITECTURE.md
├── DESIGN.md
├── SECURITY.md
├── AGENTS.md
└── README.md
```

---

## 9. Reliability, recovery & observability

- **Durable Idempotency:** Every Teams activity ID and card action ID is deduplicated in SQLite; Hermes runs use `Idempotency-Key`.
- **Mac Sleep & Tunnel Recovery:** Integration service monitors Hermes gateway health and tunnel reachability independently. On wake/reconnect, active runs are reconciled via `GET /v1/runs/{run_id}` and pending approvals are re-synced. When offline, Teams receives an explicit unavailable state rather than silent drops or fabricated progress.
- **Honest Observability:** Health counts are tagged `measured` (from Hermes/SQLite). Token usage is measured from Hermes run-completion payloads when the gateway reports them. This covers web, Teams bot, and discussion streams. The service persists it locally. It exposes token usage as `tokenUsage` with `measured`/`unavailable` provenance. Dollar cost is an **estimate** (`costProvenance: estimated`) computed only when the operator configures a price table (`HERMES365_TOKEN_PRICES_JSON`, USD per 1K tokens by exact model id); unpriced and unpriced-cache runs are counted and disclosed (`unpricedRuns`/`unpricedCacheRuns`), never silently priced at zero. Structured JSON logs (stderr/stdout, `HERMES365_LOG_LEVEL`) are emitted by the integration service. There is no separate observability package.
- **Ledger & Pushed Alerts:** Per-run token usage lands in a durable ledger (migration v13: input/output/cache-read/cache-write/reasoning tokens per run, deduped on run id across restarts) feeding by-profile/by-project aggregates plus a filtered owner query (`GET /api/v1/system/token-usage`); recorder aggregates remain authoritative over the ledger. `/system/metrics` computes threshold alerts (DB integrity, backup freshness, dead-lettered approvals, Kanban watcher failures, unhandled-rejection storms) on demand, and a 60s evaluator reuses the same computation to broadcast `system.alert` and audit `system.alert_raised`/`system.alert_resolved` on transitions only. External Kanban changes made outside the service are detected by a 30s stats-fingerprint poll bridged with native `hermes kanban watch` activity hints (watch children capped via `HERMES365_KANBAN_WATCH_MAX_BOARDS`). Approval creation also fires an app-permission Teams activity ping (ActivityFire) to env ∪ owner-principal recipients with bounded per-recipient retries. Database restore is staged (integrity-verified copy beside the live DB) and applied at next startup before the store opens.
