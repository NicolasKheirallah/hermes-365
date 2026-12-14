# Implementation roadmap

**Status:** Phases 0 through 6 implemented and verified (`v0.1.0`) for macOS and Windows.

| Phase | Goal | Verification status |
|---|---|---|
| Phase 0: Research and validation | Inspect local Hermes `v0.23.1`, check Teams SDK and manifest schemas, evaluate 5 community repos, write ADR and threat model. | Complete |
| Phase 1: Integration foundation | Build `pnpm` monorepo (`contracts`, `persistence`, `auth`, `hermes-client`, `teams-adapter`, `services/integration`), GA Teams Manifest `v1.19` (`supportsChannelFeatures: "tier1"`), and Tailscale Funnel setup. | Complete |
| Phase 2: Teams workspace | Build Fluent UI v9 SPA (`apps/web`, `packages/ui`) with Teams SSO, MSAL NAA, Light/Dark/High-Contrast sync, `⌘K` Command Palette, Agent Directory, live Model Picker, and SSE Execution Inspector. | Complete |
| Phase 3: Multi-project collaboration | Build `packages/project-management` (Hermes project import, channel binding, native Kanban and Swarm bridge, Git worktree guards, bounded multi-agent discussions). | Complete |
| Phase 4: Microsoft 365 productivity | Build `packages/microsoft-graph` (`Sites.Selected` SharePoint, idempotent one-way Planner push, draft-only Outlook/Calendar), 10 Adaptive Cards with in-place receipt updates, and Message Extension Task Modules. | Complete |
| Phase 5: Platform lifecycle and companion | Build Swift 6 macOS menu bar companion (`apps/macos`), `launchd` templates, and Windows PowerShell service/tunnel scripts. | Complete |
| Phase 6: Hardening and docs | Add security, resilience, and SQLite backup tests (`9/9` Vitest suites, `2/2` Swift XCTests), Docker templates, CI secret-leak checks, and macOS/Windows installation and setup guides. | Complete |

See [docs/MISSING_FEATURES_AND_BACKLOG.md](docs/MISSING_FEATURES_AND_BACKLOG.md) for post-`v0.1.0` work items.
