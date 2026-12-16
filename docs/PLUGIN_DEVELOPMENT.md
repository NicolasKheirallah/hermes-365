# Plugin development (`plugins/hermes365`)

> **Status:** active thin bridge. The plugin registers kanban lifecycle and approval/human-input **observers** that post advisory events to the integration service's loopback diagnostics endpoint (`POST /local/hermes-events`, diag-token authenticated). It registers no tools, holds no Microsoft 365/Bot credentials, and never calls Teams or Graph itself. The service re-reads authoritative state through its gateway/CLI clients; plugin payloads are hints only.

Hermes 365 keeps upstream Hermes core (`~/.hermes/hermes-agent`) untouched. Hermes `v0.23.1` provides native HTTP/SSE endpoints for `/p/{profile}/v1/runs`, `/approval`, `/clarify`, `/steer`, and `/stop`, plus `/api/sessions`, `/api/jobs`, `/api/model/options`, and `/v1/room-members/*`.

## Plugin files

- [plugin.yaml](../plugins/hermes365/plugin.yaml): Manifest v2 (`kind: standalone`, `api_version: 1`, `requires_hermes: ">=0.23.1,<0.24.0"` — the ceiling is deliberate: the plugin is re-audited per Hermes minor). Declares all 10 hooks it registers (`provides_hooks`); `hermes plugins validate` checks declared-vs-registered drift.
- [__init__.py](../plugins/hermes365/__init__.py): Entry point implementing `register(ctx)`. Every hook is best-effort (failures swallowed, 3 s callback timeout, 5 s dedupe), so an observer can never break a kanban transition or approval flow.

## What the plugin does

- **Kanban observers** (`kanban_task_claimed/completed/blocked`, `on_kanban_worker_spawned/exited/stale_claim`, `on_kanban_task_updated`, `on_kanban_dispatch_tick`): post `{kind, profileSlug, boardSlug, taskId, summary}` to the service, which broadcasts `kanban.updated` so Teams tabs refetch immediately instead of waiting for the 30 s stats poll. Idle dispatch ticks are suppressed in-plugin. Payloads carry ids and short summaries only — never task bodies.
- **Approval/human-input observers** (`pre_approval_request`, `on_human_input_request`): post an existence signal (redacted description truncated to 200 chars for approvals; nothing but the kind for human input). Decidable approval rows still come from the runs SSE `approval.request` path, which carries the gateway request identity.
- **Status surfaces:** `/hermes365` slash command and `hermes hermes365 status` print callback URL + whether a diag token is configured (never the token). In `plugins.isolation: host` mode the CLI command is skipped by Hermes; hooks still work.
- **Callback auth:** diag token from `HERMES365_LOCAL_DIAG_TOKEN`, else plugin config `callback_token`, else `~/.hermes365/local-diag-token` (the same 0600 file the macOS companion reads). Callback URL from plugin config `callback_url`, else `HERMES365_CALLBACK_URL`, else `http://127.0.0.1:3979/local/hermes-events`.

## Install & enable (per profile!)

A `standalone` user plugin loads **only** when listed in `plugins.enabled` of the profile that runs it — the setup wizard (`scripts/setup.mjs`, gateway stage) copies `plugins/hermes365/` into every Hermes home (default + each named profile) and runs `hermes [-p <slug>] plugins enable hermes365`. Manual equivalent per profile:

```bash
# Copy into EVERY Hermes home (default + each named profile), then enable per profile:
mkdir -p ~/.hermes/plugins && cp -R plugins/hermes365 ~/.hermes/plugins/hermes365
hermes -p default plugins enable hermes365
for slug in $(ls ~/.hermes/profiles); do
  mkdir -p ~/.hermes/profiles/$slug/plugins
  cp -R plugins/hermes365 ~/.hermes/profiles/$slug/plugins/hermes365
  hermes -p $slug plugins enable hermes365
done
hermes plugins validate ~/.hermes/plugins/hermes365
hermes plugins doctor hermes365
```

Set `HERMES365_SETUP_NO_PLUGIN=1` to skip wizard deployment. Restart the gateway after enabling (`hermes gateway restart`).

## Verified Hermes v0.23.1 surfaces

Audited against Hermes v0.23.1 source. Every route below is registered at root and multiplexed per profile at `/p/{profile}/path`; the integration service always uses the multiplexed form.

- **Health & discovery:** `GET /health` (unauthenticated), `GET /health/detailed`, `GET /v1/capabilities`, `GET /v1/models`, `GET /api/model/options` (`?refresh`, `?include_unconfigured`), `GET /v1/skills`, `GET /v1/toolsets`. Note: `/v1/capabilities` does **not** advertise jobs or room-members (`jobs_admin` is hard-coded false and the endpoint table omits them) even though the routes exist — the client's probe falls back to version-gated route-table knowledge for ≥0.23.1.
- **Sessions:** `GET/POST/PATCH/DELETE /api/sessions` (list: `limit/offset/source/title/include_children/include_hidden`; patch accepts exactly `{title, end_reason, pinned, archived, hidden, unread}`), `GET /api/sessions/{session_id}/messages` (`limit/offset/order/include_compacted`; absent limit → latest 500), `POST /api/sessions/{session_id}/fork` (`{id, title}`), `POST /api/sessions/{session_id}/chat`, `POST /api/sessions/{session_id}/chat/stream` (SSE), `POST /api/sessions/{session_id}/model` (`{model, provider, model_options}`), plus `POST /v1/chat/completions` and `POST /v1/responses` (with `GET/DELETE /v1/responses/{response_id}`).
- **Conversation mapping:** the `X-Hermes-Session-Key` header binds an external conversation ID (for example a Teams chat or channel thread) to a reset-fenced Hermes session.
- **Runs:** `POST /v1/runs` (durable idempotency store; send `Idempotency-Key`; body fields actually read: `input`, `session_id`, `model`, `provider`, `model_options{reasoning,reasoning_effort,service_tier,fast}`, `instructions`, `conversation_history`, `previous_response_id`, `author` — `prompt`/`metadata`/body `session_key` are ignored), `GET /v1/runs/{run_id}` (authority projection adds `admission_id`, `execution_generation`, `pending_controls[]`), `GET /v1/runs/{run_id}/events` (SSE; `Last-Event-ID` resume, frames carry `seq`; wire names include `message.delta`, `tool.started/completed`, **`approval.request`**, **`clarify.request`**, `reasoning.available`, `replay.truncated`), `POST /v1/runs/{run_id}/approval` (legacy `{choice, request_id?}` with choice ∈ once|session|always|deny; canonical authority requires exactly `{request_id, execution_generation, choice}`), `POST /v1/runs/{run_id}/clarify` (authority: exactly `{request_id, execution_generation, answer}`), `POST /v1/runs/{run_id}/steer`, `POST /v1/runs/{run_id}/stop`, `POST /v1/runs/{run_id}/resolve-unknown`.
- **Room grants:** `POST /v1/room-members/invitations` (Bearer API key; body `{room_id, home_install_id, authority_gateway_id, authority_epoch, member_id}`), `GET /v1/room-members/capabilities` + `POST …/grants/refresh|revoke` + `POST …/runs/close` (all require a `HermesRoom <grant>` Authorization, **not** Bearer). Reserved adapter surface; discussions still run as bounded sequential `/v1/runs`.
- **Scheduled jobs:** `GET/POST/PATCH/DELETE /api/jobs` (create also accepts `deliver`, `skills`, `repeat`, `paused`, `paused_reason`; list accepts `?include_disabled=true`), plus `/pause`, `/resume`, `/run` (run accepts a transient `{prompt}`).
- **Startup guard:** the gateway fails closed unless `API_SERVER_KEY` is configured and passes `has_usable_secret(..., min_length=16)`.
- **CLI:** `hermes kanban` (boards, create, swarm — `--verifier`/`--synthesizer` required — assign, link/unlink, block/unblock, schedule, request-review/request-changes, complete, comment, attach, runs, stats, watch, decompose, diagnostics, dispatch, gc, repair; dispatcher runs inside the gateway), `hermes project` (create, list --all, show, add-folder, remove-folder, rename, set-primary, use, archive, restore, bind-board), `hermes worktree` (list/prune/restore with `--repo`/`--json`), `hermes cron` (list/create/edit/pause/resume/run/cancel/status/runs/incidents/notepad/doctor), `hermes pause`/`resume`, `hermes gateway ensure` (credential-free readiness JSON), `hermes gateway attach`, `hermes usage --json`, `hermes insights`, `hermes logs`, `hermes doctor`, `hermes status`, `hermes approvals suggest|test`, `hermes skills` (list/search/inspect/check/install…), `hermes profile` (list/show/describe/create), `hermes sessions` (stats/export/…), `hermes plugins list --json`.

## Local validation

```bash
hermes plugins validate ./plugins/hermes365
hermes plugins doctor ./plugins/hermes365
pnpm test    # includes a fake-ctx plugin callback smoke test (tests/hermes365-plugin.test.ts)
```
