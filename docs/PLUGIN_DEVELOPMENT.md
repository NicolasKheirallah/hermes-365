# Plugin development (`plugins/hermes365`)

> **Status:** reserved scaffold — `plugin.yaml` currently declares no tools or hooks (`provides_tools: []`, `provides_hooks: []`) and `register(ctx)` is a no-op. Add entries only when a concrete gap requires an in-process hook.
>
> Hermes 365 keeps upstream Hermes core (`~/.hermes/hermes-agent`) untouched. Hermes `v0.23.1` already provides native HTTP/SSE endpoints for `/p/{profile}/v1/runs`, `/approval`, `/clarify`, `/steer`, and `/stop`. It also provides endpoints for `/api/sessions`, `/api/jobs`, `/api/model/options`, and `/v1/room-members/*`.

Add code to `plugins/hermes365/` only when a task needs an in-process Python hook (such as a custom pre-tool interceptor). Use it also for a structured bridge for a Hermes subsystem that lacks an HTTP endpoint.

## Plugin files

- [plugin.yaml](../plugins/hermes365/plugin.yaml): Manifest v2 declaring `requires_hermes: ">=0.23.1"`, `provides_tools`, and `provides_hooks`.
- [__init__.py](../plugins/hermes365/__init__.py): Entry point implementing `register(ctx)`.

## Verified Hermes v0.23.1 surfaces

Audited 2026-12-14 against a live local `v0.23.1` install (gateway source inspection). Every route below is registered at root and multiplexed per profile at `/p/{profile}/path`; the integration service always uses the multiplexed form.

- **Health & discovery:** `GET /health`, `GET /health/detailed`, `GET /v1/capabilities`, `GET /v1/models`, `GET /api/model/options`, `GET /v1/skills`, `GET /v1/toolsets`. The client caches a capabilities descriptor from `/v1/capabilities` and degrades gracefully when a capability is absent.
- **Sessions:** `GET/POST/PATCH/DELETE /api/sessions`, `GET /api/sessions/{session_id}/messages`, `POST /api/sessions/{session_id}/fork`, `POST /api/sessions/{session_id}/chat`, `POST /api/sessions/{session_id}/chat/stream` (SSE), `POST /api/sessions/{session_id}/model`, plus `POST /v1/chat/completions` and `POST /v1/responses`.
- **Conversation mapping:** the `X-Hermes-Session-Key` header binds an external conversation ID (for example a Teams chat or channel thread) to a reset-fenced Hermes session.
- **Runs:** `POST /v1/runs` (durable idempotency store; send `Idempotency-Key`), `GET /v1/runs/{run_id}`, `GET /v1/runs/{run_id}/events` (SSE), `POST /v1/runs/{run_id}/approval`, `POST /v1/runs/{run_id}/clarify`, `POST /v1/runs/{run_id}/steer`, `POST /v1/runs/{run_id}/stop`.
- **Room grants:** `POST /v1/room-members/invitations`, `GET /v1/room-members/capabilities`, `POST /v1/room-members/grants/refresh`, `POST /v1/room-members/grants/revoke`, `POST /v1/room-members/runs/close`.
- **Scheduled jobs:** `GET/POST/PATCH/DELETE /api/jobs`, plus `/pause`, `/resume`, `/run`.
- **Startup guard:** the gateway fails closed unless `API_SERVER_KEY` is configured and passes `has_usable_secret(..., min_length=16)`.
- **CLI:** `hermes kanban` (boards, create, swarm, assign, link/unlink, block/unblock, schedule, request-review/request-changes, complete, comment, attach, runs, stats, watch, decompose; dispatcher runs inside the gateway), `hermes project` (create, list, show, add-folder, remove-folder, bind-board), `hermes worktree`, `hermes pause`/`resume`, and `hermes gateway attach`.

## Local validation

```bash
hermes plugins install ./plugins/hermes365
hermes plugins validate hermes365
```
