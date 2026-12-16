# ADR-0002: Hermes API Surface Decisions (post-review)

**Status:** Accepted.
**Date:** 2026-12-16.
**Deciders:** Project Owner (via Hermes API review remediation).

---

## Context

An extensive review of the Hermes v0.23.1 surface (`~/.hermes/hermes-agent`)
against Hermes 365 usage found: the used core (runs/sessions/jobs HTTP +
kanban CLI) had three wire-shape defects versus the live gateway (approval
SSE event name `approval.request` was not parsed; approval/clarify
submissions used a payload neither legacy nor canonical-authority mode
accepts; `hermes kanban swarm` was invoked without its required
`--verifier`/`--synthesizer`), several accepted payload fields were never
sent, and entire surfaces (dashboard, `serve` RPC, ACP, proxy, MCP
management, native Teams platform, plugin SDK) were unused. This ADR
records the resulting decisions so "unused" is a choice, not an oversight.

## Decisions

### 1. Keep Hermes 365's own Teams bot; do not adopt the native Teams platform

**Decision:** Hermes 365 remains the sole Bot Framework ingress
(`POST /api/messages` on its own service, JWT + tenant/OID allowlist,
nonce-bound Adaptive Card approvals, project binding, Graph activity
fire, discussions). Hermes' bundled `teams` platform plugin (same
default port 3978 / `/api/messages`) is **not** enabled.

**Alternatives rejected:** Adopting the native adapter outright — it
would bypass Hermes 365's project binding, payload-hash approvals, RBAC,
and discussion orchestration, and both bots cannot share one Azure app
endpoint. Tapping it via `register_platform_handler` — in-process only,
and still leaves two ingress authorities.

**Revisit when:** Hermes 365's bot layer needs platform features the
native adapter gains first (message extensions parity, meeting
pipelines), or Hermes ships covered project-binding hooks.

### 2. Defer `hermes serve` / TUI-gateway RPC and hosted rooms

**Decision:** Stay on the converged 8642 HTTP/SSE gateway + CLI bridges.
Hosted rooms (`groups.*` RPC, room-member grants) are not adopted now;
the room-grant client surface is kept wire-correct (HermesRoom auth,
full grant lifecycle) so adoption later needs no protocol work.
Discussions remain bounded sequential `/v1/runs`.

**Alternatives rejected:** Replacing runs+CLI assembly with the
`/api/ws` JSON-RPC authority in one step — a framework adoption
(ticket minting, canonical contracts, interactive-grant gating), not a
drop-in client.

**Revisit when:** discussion ergonomics (true multi-party room state)
outgrow the sequential orchestrator, or run-control gaps appear that
only the canonical session API fills.

### 3. Dashboard / Webapp / Desktop / ACP / Proxy remain unused

**Decision:** No client code targets port 9119 (dashboard), 9120
(webapp), ACP stdio, or the 8645 credential-attaching proxy. The
dashboard is documented as an owner escape hatch only.

**Rationale:** competing admin UI shells with cookie/session-token auth
that does not map to Teams MSAL; ACP is editor-only; the proxy's
any-bearer model contradicts fail-closed tenant/OID enforcement.

### 4. Plugin is an observer bridge, never a second ingress

**Decision:** `plugins/hermes365` registers kanban + approval/human-input
observers that POST advisory events to the loopback diag endpoint
(`POST /local/hermes-events`). It registers no tools, no platform, no
gateway routes, and holds no M365 credentials. No
`register_platform_handler("api_server", …)` route injection (it would
bypass the `API_SERVER_KEY` guard and `/p/{profile}/` mirroring).

**Consequences:** per-profile install+enable is required (standalone
gate); the setup wizard performs it. The manifest pins
`requires_hermes: ">=0.23.1,<0.24.0"` so a Hermes minor bump disables
the plugin loudly (recorded error) instead of misbehaving silently;
re-audit + bump per release.

### 5. Approval identity is gateway-shaped end to end

**Decision:** Approval rows persist the gateway `request_id`,
`execution_generation`, offered `choices[]` (migration v16), and the redacted flagged `command`/`description` (v17)
decisions record the chosen scope (`once|session|always|deny`);
submission follows the mode the gateway is in (authority exact-shape
when generation+request_id resolve, legacy `{choice, request_id?}`
otherwise), resolving missing identity from the run's
`pending_controls` projection. SSE parsing handles the live wire names
(`approval.request`, `clarify.request`, `reasoning.available`,
`replay.truncated`) with `seq` capture + `Last-Event-ID` resume.

**Consequences:** older approval rows (pre-v16) forward via the
pending-controls fallback; mock fixtures must mirror gateway wire
shapes, not invented ones.

### 6. Capability detection: flags first, versioned route table second

**Decision:** `/v1/capabilities` remains the primary probe, but jobs and
room-grants — which the 0.23.1 payload never advertises despite the
routes existing — are additionally derived from the verified ≥0.23.1
route table. Unknown/future versions fabricate nothing.

## Consequences

- The P0 defects (approval chain, clarify, swarm argv) are fixed with
  gateway-faithful contract tests; the diag-route pin test now includes
  `POST /local/hermes-events`.
- New CLI bridges (project writes, worktree prune/restore, cron
  cancel/notepad/incidents-ack, usage/insights/logs/doctor/status,
  gateway ensure, plugins list/show/capabilities, approvals
  suggest/test, skills catalog/list/check/inspect, profiles,
  sessions stats/export) are owner-gated reads/writes behind existing
  route auth + audit; dangerous verbs (auth/secrets, `--fix`,
  `--apply`, clone modes, follow-mode logs) remain unexposed.
- Strategic surfaces (native Teams, serve/hosted rooms) stay deferred
  with explicit revisit triggers instead of accidental drift.
