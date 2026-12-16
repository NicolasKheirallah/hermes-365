/**
 * Single source of truth for the reported service version. MUST equal the
 * root package.json "version" (guarded by tests/config-validation.test.ts);
 * health payloads and the OpenAPI info block both read it from here.
 */
export const SERVICE_VERSION = "0.3.0";

export function buildOpenApiDocument(serverUrl = "http://127.0.0.1:3978"): Record<string, unknown> {
  return {
    openapi: "3.1.0",
    info: {
      title: "Hermes 365 Integration Service API",
      version: SERVICE_VERSION,
      description:
        "Local-first Microsoft Teams collaboration API over an existing Hermes Agent v0.23.1 installation. Path registry is hand-maintained in parity with the integration-service routes; request/response validation uses the Zod schemas in this package at runtime.",
    },
    servers: [{ url: serverUrl }],
    components: {
      securitySchemes: {
        entraBearer: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description: "Microsoft Entra ID JWT (single-tenant, owner-allowlisted).",
        },
      },
    },
    security: [{ entraBearer: [] }],
    paths: {
      "/healthz": {
        get: {
          summary: "Minimal public liveness check",
          security: [],
          responses: { "200": { description: "Service is alive" } },
        },
      },
      "/privacy": {
        get: {
          summary: "Public privacy policy document (Teams manifest privacyUrl)",
          security: [],
          responses: { "200": { description: "HTML privacy policy" } },
        },
      },
      "/terms": {
        get: {
          summary: "Public terms of use document (Teams manifest termsOfUseUrl)",
          security: [],
          responses: { "200": { description: "HTML terms of use" } },
        },
      },
      "/api/v1/health": {
        get: {
          summary: "Detailed authenticated health, Hermes capabilities, and tunnel status",
          responses: { "200": { description: "Detailed health status" } },
        },
      },
      "/api/v1/agents": {
        get: {
          summary: "List discovered local Hermes agent profiles (secrets never read)",
          responses: { "200": { description: "Array of AgentProfile objects" } },
        },
      },
      "/api/v1/agents/{slug}": {
        get: {
          summary: "Get details for a specific Hermes agent profile",
          parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            "200": { description: "AgentProfile" },
            "404": { description: "Profile not found" },
          },
        },
      },
      "/api/v1/runs": {
        post: {
          summary: "Start an idempotent asynchronous Hermes agent run",
          responses: { "202": { description: "Run accepted" } },
        },
      },
      "/api/v1/runs/{runId}/events": {
        get: {
          summary: "Stream live SSE events for an active Hermes run",
          parameters: [
            { name: "runId", in: "path", required: true, schema: { type: "string" } },
            { name: "profile", in: "query", required: true, schema: { type: "string" } },
          ],
          responses: { "200": { description: "text/event-stream of RunEvent JSON payloads" } },
        },
      },
      "/api/v1/approvals": {
        get: {
          summary: "List pending approval requests",
          responses: { "200": { description: "Array of ApprovalRequest objects" } },
        },
      },
      "/api/v1/approvals/{id}/requeue": {
        post: { summary: "Requeue a dead-lettered approval forward and retry immediately (owner only)" },
      },
      "/api/v1/approvals/{id}/decide": {
        post: {
          summary: "Approve or deny a pending approval request (nonce-protected, atomic, updates Teams card in-place)",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            "200": { description: "Approval decision recorded and forwarded to Hermes" },
            "409": { description: "Already decided, expired, or invalid nonce" },
          },
        },
      },
      "/api/v1/models/options": { get: { summary: "List live Hermes model providers and models" } },
      "/api/v1/agents/{slug}/model": { patch: { summary: "Change default model/provider for a Hermes profile" } },
      "/api/v1/agents/{slug}/sessions": {
        get: { summary: "List profile sessions" },
        post: { summary: "Create profile session" },
      },
      "/api/v1/agents/{slug}/sessions/search": {
        get: { summary: "Server-side cross-session message content search" },
      },
      "/api/v1/agents/{slug}/skills": { get: { summary: "Inspect profile skills" } },
      "/api/v1/agents/{slug}/toolsets": { get: { summary: "Inspect profile toolsets" } },
      "/api/v1/events": { get: { summary: "Real-time cross-surface SSE Event Bus" } },
      "/api/v1/projects": { get: { summary: "List projects" }, post: { summary: "Create or update project" } },
      "/api/v1/projects/import-hermes": { post: { summary: "Idempotently import local Hermes projects" } },
      "/api/v1/projects/{id}/kanban": { get: { summary: "List Kanban tasks for project" } },
      "/api/v1/projects/{id}/kanban/swarm": { post: { summary: "Launch native Hermes Kanban Swarm" } },
      "/api/v1/projects/{id}/discussions": {
        get: { summary: "List saved project discussions" },
        post: { summary: "Run bounded multi-agent discussion" },
      },
      "/api/v1/projects/{id}/decisions": {
        get: { summary: "List project decisions" },
        post: { summary: "Record decision" },
      },
      "/api/v1/projects/{id}/decisions/{decisionId}": {
        delete: { summary: "Delete a project decision" },
      },
      "/api/v1/projects/{id}/worktrees": {
        get: { summary: "List Git worktrees" },
        post: { summary: "Create a Git worktree for the project repo" },
      },
      "/api/v1/jobs": { get: { summary: "List scheduled Hermes jobs" }, post: { summary: "Create scheduled job" } },
      "/api/v1/cron/status": { get: { summary: "Cron scheduler status (CLI stdout)" } },
      "/api/v1/cron/runs": { get: { summary: "Cron execution history (CLI stdout)" } },
      "/api/v1/cron/incidents": { get: { summary: "Cron failure incidents (CLI stdout)" } },
      "/api/v1/cron/doctor": { get: { summary: "Cron health check (CLI stdout)" } },
      "/api/v1/cron/list": { get: { summary: "List scheduled jobs via CLI (includes disabled with ?all=true)" } },
      "/api/v1/cron/jobs/{jobId}/cancel": { post: { summary: "Stop a job's live run (owner)" } },
      "/api/v1/cron/incidents/{incidentId}/ack": { post: { summary: "Acknowledge a cron failure incident (owner)" } },
      "/api/v1/cron/jobs/{jobId}/notepad": {
        get: { summary: "Read a job's durable notepad" },
        post: { summary: "Write/delete a job notepad entry (owner)" },
      },
      "/api/v1/system/hermes/usage": {
        get: { summary: "Provider quota/rate-limit windows (owner, hermes usage --json)" },
      },
      "/api/v1/system/hermes/insights": { get: { summary: "Session usage/cost insights (owner)" } },
      "/api/v1/system/hermes/logs": { get: { summary: "Bounded Hermes log tail (owner)" } },
      "/api/v1/system/hermes/doctor": { get: { summary: "Static Hermes doctor report (owner)" } },
      "/api/v1/system/hermes/status": { get: { summary: "Full Hermes component status (owner)" } },
      "/api/v1/system/hermes/monitoring": { get: { summary: "Gateway monitoring posture (owner)" } },
      "/api/v1/system/hermes/gateway-ensure": {
        post: { summary: "Ensure gateway runtime (may start it; owner, audited)" },
      },
      "/api/v1/system/hermes/gateway-status": { get: { summary: "Gateway service status (owner)" } },
      "/api/v1/system/hermes/gateway-list": { get: { summary: "Per-profile gateway status list (owner)" } },
      "/api/v1/system/hermes/plugins": { get: { summary: "Installed Hermes plugins as JSON (owner)" } },
      "/api/v1/system/hermes/plugins/{name}": { get: { summary: "One plugin's details (owner)" } },
      "/api/v1/system/hermes/plugins-capabilities": {
        get: { summary: "Declared vs granted plugin capabilities (owner)" },
      },
      "/api/v1/system/hermes/approvals/suggestions": {
        get: { summary: "Approval allowlist proposals, dry-run only (owner)" },
      },
      "/api/v1/system/hermes/approvals/test": { post: { summary: "Dry-run approval verdict for a command (owner)" } },
      "/api/v1/system/hermes/skills/search": { get: { summary: "Search skill registries as JSON (owner)" } },
      "/api/v1/system/hermes/skills/inspect": {
        get: { summary: "Preview a registry skill without installing (owner)" },
      },
      "/api/v1/system/hermes/skills/check": { get: { summary: "Check hub skills for updates (owner)" } },
      "/api/v1/system/hermes/skills/list": {
        get: { summary: "Installed skills via CLI, optionally per-profile (owner)" },
      },
      "/api/v1/system/hermes/profiles": {
        get: { summary: "Authoritative profile list via CLI (owner)" },
        post: { summary: "Create a fresh profile without clones (owner)" },
      },
      "/api/v1/system/hermes/profiles/{slug}": { get: { summary: "Profile details via CLI (owner)" } },
      "/api/v1/system/hermes/profiles/{slug}/describe": { post: { summary: "Set a profile description (owner)" } },
      "/api/v1/agents/{slug}/sessions/stats": { get: { summary: "Session-store statistics for a profile (owner)" } },
      "/api/v1/agents/{slug}/sessions/export": { get: { summary: "Export profile sessions as JSONL/trace (owner)" } },
      "/api/v1/projects/hermes": { post: { summary: "Create a Hermes-side project and mirror-sync it (owner)" } },
      "/api/v1/projects/{id}/hermes-ops": { post: { summary: "Hermes project operations incl. bind-board (owner)" } },
      "/api/v1/projects/{id}/worktrees/prune": {
        post: { summary: "Reclaim merged worktrees/branches, dry-run by default (owner)" },
      },
      "/api/v1/projects/{id}/worktrees/restore": { post: { summary: "Restore an archived worktree (owner)" } },
      "/api/v1/system/{action}": { post: { summary: "Emergency pause or resume Hermes dispatch" } },
      "/api/v1/system/backup": { post: { summary: "Trigger hot SQLite backup snapshot" } },
      "/api/v1/system/restore": {
        post: { summary: "Stage a verified backup for restore-on-restart (owner, confirmed)" },
      },
      "/api/v1/system/backups": { get: { summary: "List SQLite backups available for restore (owner)" } },
      "/api/v1/system/metrics": { get: { summary: "Process/store metrics snapshot (owner)" } },
      "/api/v1/system/token-usage": {
        get: { summary: "Filtered per-run token usage ledger query (owner)" },
      },
      "/api/v1/principals": { get: { summary: "List RBAC principals" }, post: { summary: "Add/update principal" } },
      "/api/v1/m365/calendar/upcoming": { get: { summary: "Read upcoming Outlook calendar events" } },
      "/api/v1/m365/sharepoint/sites": { get: { summary: "Search SharePoint sites" } },
      "/api/v1/m365/planner/plans": { get: { summary: "List Microsoft Planner plans" } },
      "/api/v1/m365/users/search": { get: { summary: "Search directory users for principal grants (owner)" } },
      "/readyz": { get: { summary: "Minimal tokenless readiness (boolean Hermes reachability only)", security: [] } },
      "/api/v1/runs/active": { get: { summary: "List persisted active runs" } },
      "/api/v1/runs/{runId}": { get: { summary: "Get Hermes run status" } },
      "/api/v1/runs/{runId}/steer": { post: { summary: "Steer an active run mid-execution" } },
      "/api/v1/runs/{runId}/stop": { post: { summary: "Stop an active run" } },
      "/api/v1/runs/{runId}/clarify": { post: { summary: "Submit a clarification answer to a run" } },
      "/api/v1/agents/{slug}/sessions/{sessionId}": {
        get: { summary: "Get a profile session" },
        patch: { summary: "Update a profile session" },
        delete: { summary: "Delete a profile session" },
      },
      "/api/v1/agents/{slug}/sessions/{sessionId}/messages": { get: { summary: "List messages in a profile session" } },
      "/api/v1/agents/{slug}/sessions/{sessionId}/fork": { post: { summary: "Fork a profile session" } },
      "/api/v1/agents/{slug}/sessions/{sessionId}/model": { post: { summary: "Lock a model for a session" } },
      "/api/v1/agents/{slug}/models": { get: { summary: "List models available to a profile" } },
      "/api/v1/agents/{slug}/memory": {
        get: { summary: "Read profile MEMORY.md/USER.md" },
        put: { summary: "Write profile MEMORY.md/USER.md (owner only)" },
      },
      "/api/v1/skills": { get: { summary: "List discovered Hermes skills" } },
      "/api/v1/skills/{skillSlug}": { get: { summary: "Read one SKILL.md" } },
      "/api/v1/artifacts": { get: { summary: "List discovered profile artifacts" } },
      "/api/v1/artifacts/{artifactId}": { get: { summary: "Read one artifact preview" } },
      "/api/v1/audit": {
        get: { summary: "List audit events (paginated; filters: action, outcome, actorOid, since; total included)" },
      },
      "/api/v1/config/chief-of-staff": { post: { summary: "Set the Chief of Staff profile slug (owner only)" } },
      "/api/v1/jobs/{jobId}/{action}": { post: { summary: "Pause, resume, or run a scheduled job" } },
      "/api/v1/jobs/{jobId}": {
        get: { summary: "Get one scheduled job" },
        delete: { summary: "Delete a scheduled job" },
        patch: { summary: "Update a scheduled job" },
      },
      "/api/v1/projects/{id}": {
        patch: { summary: "Update a project" },
        delete: { summary: "Archive a project (owner only)" },
      },
      "/api/v1/projects/by-channel/{channelId}": { get: { summary: "Resolve a Teams channel to its bound project" } },
      "/api/v1/projects/{id}/kanban/tasks": { post: { summary: "Create a native Hermes Kanban task" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}": {
        get: { summary: "Show one Kanban task" },
        patch: { summary: "Edit Kanban task fields" },
      },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/{action}": {
        post: { summary: "Transition a Kanban task (complete/block/unblock/request-review)" },
      },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/comment": { post: { summary: "Comment on a Kanban task" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/assign": { post: { summary: "Assign a Kanban task" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/decompose": {
        post: { summary: "Decompose a Kanban task into subtasks" },
      },
      "/api/v1/projects/{id}/kanban/boards": {
        get: { summary: "List Hermes Kanban boards" },
        post: { summary: "Create a Hermes Kanban board" },
      },
      "/api/v1/projects/{id}/sharepoint": { get: { summary: "List documents in the bound SharePoint site" } },
      "/api/v1/projects/{id}/sharepoint/items/{itemId}": {
        get: { summary: "Read one SharePoint document as untrusted data" },
      },
      "/api/v1/projects/{id}/sharepoint/documents": {
        post: { summary: "Publish a document to the bound SharePoint site" },
      },
      "/api/v1/projects/{id}/planner/push": {
        post: { summary: "Push (or update) a Kanban milestone in Microsoft Planner" },
      },
      "/api/v1/projects/{id}/outlook/draft": { post: { summary: "Create an Outlook draft (never sends)" } },
      "/api/v1/m365/planner/plans/{planId}/buckets": { get: { summary: "List Planner buckets for a plan" } },
      "/api/v1/m365/teams/activity-notification": { post: { summary: "Send a Teams activity-feed notification" } },
      "/api/v1/principals/{oid}": { delete: { summary: "Delete a principal (owner only)" } },
      "/api/v1/teams/test-proactive": { post: { summary: "Send a test proactive Teams message (owner only)" } },
      "/api/messages": { post: { summary: "Azure Bot Framework webhook (Bot JWT verified)", security: [] } },
      "/app-config.json": { get: { summary: "Public Entra client/tenant/host bootstrap values", security: [] } },
      "/api/v1/openapi.json": { get: { summary: "This OpenAPI document" } },
      "/app/{splat}": { get: { summary: "SPA fallback for in-app routes", security: [] } },
      "/api/v1/skills/install": { post: { summary: "Install a Hermes skill by identifier (owner, confirmed)" } },
      "/api/v1/projects/{id}/worktrees/diff": { get: { summary: "Diff inspector data for one worktree" } },
      "/api/v1/projects/{id}/worktrees/verdict": { post: { summary: "Post a worktree review verdict card to Teams" } },
      "/api/v1/projects/{id}/kanban/stats": { get: { summary: "Kanban board statistics" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/link": { post: { summary: "Link parent dependency" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/unlink": { post: { summary: "Unlink parent dependency" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/schedule": { post: { summary: "Schedule (park) a Kanban task" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/request-changes": {
        post: { summary: "Reviewer verdict: request changes" },
      },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/reopen-review": { post: { summary: "Reopen a review task" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/promote": { post: { summary: "Promote task to ready" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/archive": { post: { summary: "Archive a Kanban task" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/specify": { post: { summary: "Generate task specification" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/set-model": {
        post: { summary: "Set or clear task model override" },
      },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/claim": { post: { summary: "Atomically claim a ready task" } },
      "/api/v1/projects/{id}/kanban/assignees": { get: { summary: "List agent assignees for a project board" } },
      "/api/v1/projects/{id}/kanban/diagnostics": { get: { summary: "Kanban board diagnostics" } },
      "/api/v1/projects/{id}/kanban/dispatch": { post: { summary: "Dispatch ready Kanban tasks" } },
      "/api/v1/projects/{id}/kanban/repair": { post: { summary: "Repair Kanban board state" } },
      "/api/v1/projects/{id}/kanban/gc": { post: { summary: "Run Kanban garbage collection" } },
      "/api/v1/projects/{id}/kanban/boards/{boardSlug}/rename": { post: { summary: "Rename a Kanban board" } },
      "/api/v1/projects/{id}/kanban/boards/{boardSlug}/set-default-workdir": {
        post: { summary: "Set a board's default worktree directory" },
      },
      "/api/v1/projects/{id}/kanban/boards/{boardSlug}/archive": { post: { summary: "Archive a Kanban board" } },
      "/api/v1/projects/{id}/kanban/boards/{boardSlug}/export": { post: { summary: "Export a Kanban board" } },
      "/api/v1/projects/{id}/kanban/boards/import": { post: { summary: "Import a Kanban board" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/context": { get: { summary: "Get full task context" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/log": { get: { summary: "Get task execution log" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/runs": { get: { summary: "List runs for a Kanban task" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/attachments": {
        get: { summary: "List task attachments" },
        post: { summary: "Add a task attachment" },
      },
      "/api/v1/projects/{id}/kanban/attachments/{attachmentId}": { delete: { summary: "Delete a task attachment" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/reclaim": { post: { summary: "Reclaim a claimed task" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/reassign": { post: { summary: "Reassign a Kanban task" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/complete": { post: { summary: "Complete a Kanban task" } },
      "/api/v1/projects/{id}/kanban/tasks/batch": { post: { summary: "Batch task operations" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/notify": { get: { summary: "Get task notification state" } },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/notify-subscribe": {
        post: { summary: "Subscribe to task notifications" },
      },
      "/api/v1/projects/{id}/kanban/tasks/{taskId}/notify-unsubscribe": {
        post: { summary: "Unsubscribe from task notifications" },
      },
      "/api/v1/projects/{id}/discussions/{discussionId}/post-to-channel": {
        post: { summary: "Post discussion synthesis to the bound Teams channel (owner)" },
      },
    },
  };
}
