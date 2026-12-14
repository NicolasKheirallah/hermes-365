# ADR-0001: Core Architecture for Hermes 365

**Status:** Accepted  
**Date:** 2026-12-14  
**Decision Makers:** Project Owner & Principal Architecture Review

---

## Context

Hermes 365 connects a local-first macOS installation of **Hermes Agent (`v0.23.1`)**—hosting ~80 pre-configured specialist profiles (including `chief-of-staff`), 6 existing projects, and an active native Kanban board—into **Microsoft Teams** as a collaborative AI organization workspace, targeting near-zero fixed infrastructure and licensing costs.

## Decisions

### 1. Zero-Fork Hermes Integration via Native API Server & CLI
- **Decision:** Consume Hermes v0.23.1 strictly via its native converged gateway HTTP/SSE API (`/p/{profile}/v1/runs`, `/api/sessions`, `/api/jobs`, `/v1/room-members/*`), native CLI (`hermes kanban`, `hermes project`, `hermes worktree`), and a thin optional plugin (`plugins/hermes365`) plus local SQLite overlay for any missing features. Never modify Hermes core.
- **Alternatives Rejected:** Forking Hermes core (high maintenance burden); reading/mutating Hermes internal SQLite databases directly from Node (unsafe locking/schema coupling).
- **Consequences:** Seamless compatibility with upstream Hermes upgrades; graceful degradation via capability negotiation.

### 2. Standard Teams Custom App + Azure Bot F0 + Entra ID Single-Tenant (No Agent 365)
- **Decision:** Use GA Teams Manifest `v1.19` with `supportsChannelFeatures: "tier1"` and `webApplicationInfo` (amended from `v1.31` / `nestedAppAuthInfo` after live Teams Admin Center validation rejected preview-only `nestedAppAuthInfo`), Nested App Authentication (NAA) with `@azure/msal-browser`, a free Azure Bot F0 registration (`$0/mo`), and a single-tenant Entra ID app registration in the owner's M365 tenant.
- **Alternatives Rejected:** Microsoft Agent 365 / Copilot Studio (`Hermes-A365` pattern requires `$15–$99/user/mo` licensing); legacy BotBuilder v4 / deprecated TeamsFx.
- **Consequences:** `$0/mo` additional Microsoft licensing; clean identity abstraction preserves an optional future plugin point for Agent 365.

### 3. Single-Owner First with Extensible RBAC Schema
- **Decision:** Lock authorization by default to the owner's exact Entra Tenant ID (`tid`) and Object ID (`oid`), while storing an explicit `principals` + `project_memberships` RBAC schema in SQLite for future teammate onboarding.
- **Consequences:** Minimal attack surface for a Mac-hosted privileged agent runtime, without painting the data model into a single-user corner.

### 4. Tailscale Funnel as Primary Zero-Cost Tunnel (Behind `TunnelProvider` Interface)
- **Decision:** Use **Tailscale Funnel** as the primary stable `https://<node>.<tailnet>.ts.net` HTTPS ingress, abstracted behind `TunnelProvider` with optional Cloudflare Named Tunnel and Microsoft Dev Tunnels adapters.
- **Alternatives Rejected:** Paid cloud reverse proxies / Azure Container Apps; requiring a paid custom domain for v1.
- **Consequences:** Zero domain or cloud cost, automatic Let's Encrypt TLS, stable bot endpoint across restarts.

### 5. Hybrid Teams UX (Native Bot + Shared Fluent UI v9 Tab/Web SPA)
- **Decision:** Use the Teams Bot for Chief of Staff chat, quick `@mentions`, Adaptive Card approvals, proactive alerts, and concise decision summaries; use the shared React + Fluent UI v9 SPA (Teams Personal/Channel Tab + standalone web) for streaming conversations, multi-agent debates, Kanban boards, and execution inspection.
- **Consequences:** Respects Teams' single-bot identity model and channel rate limits while delivering Linear/Raycast-grade workspace density.

### 6. Mandatory Git Worktree Isolation for Modifying Tasks
- **Decision:** All coding/file-modifying agent tasks execute in isolated Git worktrees on dedicated task branches (`hermes project bind-board` / `hermes worktree`). Merging or pushing requires human approval. Read-only research/review may inspect repos directly.
- **Consequences:** Protects the user's active working checkout and prevents concurrent agent write collisions.

### 7. Scoped M365 Productivity Integration (Phase 4)
- **Decision:** SharePoint links existing sites/libraries (`Sites.Selected` / scoped delegated access) with approval for folder/doc writes; Planner receives one-way pushes from Hermes Kanban (preventing sync loops); Outlook/Calendar supports read context + draft-only creation (explicit approval to send).
- **Consequences:** High practical value with least-privilege Graph scopes and zero competing task-management state.

### 8. Standard Guardrails Approval Model
- **Decision:** New projects default to Standard Guardrails: autonomous read & isolated worktree coding; per-task pause with Teams Adaptive Card + macOS notification for Git push/merge, destructive operations, external communications, M365 writes, and privileged commands, without blocking independent tasks.
- **Consequences:** Balances autonomous productivity with verifiable human-in-the-loop safety.

### 9. Tooling: `pnpm` Workspaces + SwiftPM
- **Decision:** Use `pnpm` workspaces for the TypeScript monorepo (`services/integration`, `apps/web`, `apps/teams`, `packages/*`) and Swift Package Manager (`SwiftPM`) for the Phase 5 native macOS menu bar companion (`apps/macos`).
- **Consequences:** Fast, strict dependency resolution for TypeScript and reproducible, Xcode-optional builds for macOS.
