# ADR-0001: Core Architecture for Hermes 365

**Status:** Accepted.  
**Date:** 2026-12-14.  
**Decision Makers:** Project Owner & Principal Architecture Review.

---

## Context

Hermes 365 connects a local-first macOS installation of **Hermes Agent (`v0.23.1`)** into **Microsoft Teams**. The Teams workspace is for collaborative AI organization work. The local installation hosts ~80 pre-configured specialist profiles. They include `chief-of-staff`. It also hosts 6 existing projects and an active native Kanban board. It targets near-zero fixed infrastructure and licensing costs.

## Decisions

### 1. Zero-fork Hermes integration via native API server & CLI

**Decision:** Consume Hermes v0.23.1 strictly via its native converged gateway HTTP/SSE API. The API includes `/p/{profile}/v1/runs`, `/api/sessions`, `/api/jobs`, and `/v1/room-members/*`. Use the native CLI (`hermes kanban`, `hermes project`, and `hermes worktree`). Add a thin optional plugin (`plugins/hermes365`). Add a local SQLite overlay for any missing features. Never modify Hermes core.

**Alternatives Rejected:** Forking Hermes core (high maintenance burden); reading/mutating Hermes internal SQLite databases directly from Node (unsafe locking/schema coupling).

**Consequences:** Compatibility with upstream Hermes upgrades; graceful degradation via capability negotiation.

### 2. Standard Teams custom app + Azure Bot F0 + Entra ID single-tenant (no Agent 365)

**Decision:** Use GA Teams Manifest `v1.19`. Add `supportsChannelFeatures: "tier1"` and `webApplicationInfo`. Live Teams Admin Center validation rejected preview-only `nestedAppAuthInfo`. The team therefore amended the choice from `v1.31` / `nestedAppAuthInfo`. Use Nested App Authentication (NAA) with `@azure/msal-browser`. Use a free Azure Bot F0 registration (`$0/mo`). Use a single-tenant Entra ID app registration in the owner's M365 tenant.

*(Superseded in part — the amendments below carry the current truth: shipped package is manifest v1.22; the v1.19 choice above is the historical record.)*

> **Amendment (2026-12):** The shipped Teams package is now manifest **v1.22**, generated from `apps/teams/manifest.template.json`; live Admin Center acceptance of that package is still pending. Treat [docs/SETUP.md](../SETUP.md) as the accurate pointer for current versions, consents, and upload steps — this ADR records the original decision and its rationale, not the current package version.
>
> **Amendment (2026-12-15, schema retarget):** The template now targets manifest schema **v1.25** (`$schema` + `manifestVersion`), resolving the single-property strict-validation failure recorded below: `supportsChannelFeatures` is declared by the 1.25 schema (measured: 0 errors), while 1.19/1.22 reject it. `nestedAppAuthInfo` remains valid under 1.25. Live Admin Center acceptance is still pending and remains the production gate; this retarget removes the known schema-level failure, not the host-validation requirement.

**Alternatives Rejected:** Microsoft Agent 365 / Copilot Studio (requires `$15–$99/user/mo` licensing); legacy BotBuilder v4 / deprecated TeamsFx.

**Consequences:** `$0/mo` additional Microsoft licensing; clean identity abstraction preserves an optional future plugin point for Agent 365.

**Amendment (2026-12-15):** the shipped template now targets manifest schema `1.22`, whose GA schema defines `nestedAppAuthInfo` (the property preview-era validation rejected). The `supportsChannelFeatures: "tier1"` setting is retained per `docs/SETUP.md`. Until this exact 1.22 package is uploaded/sideloaded successfully, Admin Center acceptance of `nestedAppAuthInfo` under 1.22 remains schema inference rather than live validation. The original v1.19 decision above stands as the historical record of why tier1 was settled on.

**Amendment (2026-12-15, validation caveat):** strict validation of the shipped template against the published 1.19 and 1.22 schemas flags one pre-existing property, `supportsChannelFeatures`, which neither published schema declares. It is left as-is pending Teams-admin/upload validation; do not confuse it with the `nestedAppAuthInfo` block, which validates cleanly. The single prefetch entry mirrors the first MSAL request the web app makes in Teams (`HermesAuthClient.updateScopes()` in `apps/web/src/auth/teams-auth.ts`): base-origin `redirectUri` `https://<PUBLIC_DOMAIN>` and scope `api://<PUBLIC_DOMAIN>/<ENTRA_CLIENT_ID>/access_as_user`. Graph-scope prefetch entries are deliberately omitted — the exact scope-string form Teams expects for Graph resources is unverified without broker validation against a live tenant.

**Measured (2026-12-15):** the packaged manifest fails strict validation against the published 1.19 and 1.22 schemas with exactly that one error (`supportsChannelFeatures` unexpected) and passes the published 1.25 schema with 0 errors. Retargeting the template to 1.25 or dropping the property is a packaging decision to settle at live upload validation; until then the shipped template carried a known single-property failure against its declared 1.22 schema. **Update (audit remediation):** the template has been retargeted to schema 1.25 (the schema this measurement passes); live Admin Center upload validation of the exact package remains pending and acceptance is still unverified until a real upload succeeds.

### 3. Single-owner first with extensible RBAC schema

**Decision:** Lock authorization by default to the owner's exact Entra Tenant ID (`tid`) and Object ID (`oid`). Store an explicit `principals` + `project_memberships` RBAC schema in SQLite for future teammate onboarding.

**Consequences:** Minimal attack surface for a Mac-hosted privileged agent runtime, without painting the data model into a single-user corner.

### 4. Tailscale Funnel as primary zero-cost tunnel (behind `TunnelProvider` interface)

**Decision:** Use **Tailscale Funnel** as the primary stable `https://<node>.<tailnet>.ts.net` HTTPS ingress. Abstract it behind `TunnelProvider`. Optional adapters include Cloudflare Named Tunnel and Microsoft Dev Tunnels.

**Alternatives Rejected:** Paid cloud reverse proxies / Azure Container Apps; requiring a paid custom domain for v1.

**Consequences:** Zero domain or cloud cost, automatic Let's Encrypt TLS, stable bot endpoint across restarts.

### 5. Hybrid Teams UX (native bot + shared Fluent UI v9 tab/web SPA)

**Decision:** Use the Teams Bot for Chief of Staff chat and quick `@mentions`. Use it for Adaptive Card approvals, proactive alerts, and concise decision summaries. Use the shared React + Fluent UI v9 SPA (Teams Personal/Channel Tab + standalone web) for streaming conversations, multi-agent debates, Kanban boards, and execution inspection.

**Consequences:** Respects Teams' single-bot identity model and channel rate limits while delivering dense, keyboard-fluent workspace UX.

### 6. Mandatory Git worktree isolation for modifying tasks

**Decision:** All coding/file-modifying agent tasks execute in isolated Git worktrees on dedicated task branches (`hermes project bind-board` / `hermes worktree`). Merging or pushing requires human approval. Read-only research/review may inspect repos directly.

**Consequences:** Protects the user's active working checkout and prevents concurrent agent write collisions.

### 7. Scoped M365 productivity integration (Phase 4)

**Decision:** SharePoint links existing sites and libraries (`Sites.Selected` / scoped delegated access). Folder and document writes need approval. Planner receives one-way pushes from Hermes Kanban. This prevents sync loops. Outlook/Calendar supports read context + draft-only creation. Sending mail needs explicit approval.

**Consequences:** High practical value with least-privilege Graph scopes and zero competing task-management state.

### 8. Standard guardrails approval model

**Decision:** New projects default to Standard Guardrails. They allow autonomous read and isolated worktree coding. They pause per task with a Teams Adaptive Card and a macOS notification. The pause applies to Git push/merge, destructive operations, external communications, M365 writes, and privileged commands. It does not block independent tasks.

**Consequences:** Balances autonomous productivity with verifiable human-in-the-loop safety.

### 9. Tooling: `pnpm` workspaces + SwiftPM

**Decision:** Use `pnpm` workspaces for the TypeScript monorepo (`services/integration`, `apps/web`, `apps/teams`, and `packages/*`). Use Swift Package Manager (`SwiftPM`) for the Phase 5 native macOS menu bar companion (`apps/macos`).

**Consequences:** Fast, strict dependency resolution for TypeScript and reproducible, Xcode-optional builds for macOS.
