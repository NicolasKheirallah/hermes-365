# Scope and non-goals

## Included in Hermes 365

- **Profile discovery:** Reads local Hermes profiles under `~/.hermes/profiles/` (macOS/Linux/WSL2) or `%USERPROFILE%\.hermes\profiles\` (Windows), preserving models, skills, memory, and `profile.yaml` team sections without touching secret files.
- **Model switching:** Lists only registered and authenticated Hermes providers per profile and updates `model.default` and `model.provider` via `hermes -p <slug> config set`.
- **Hybrid Teams interface:** Combines a conversational Teams Bot (Chief of Staff chat, `@agent` mentions, slash commands, Adaptive Cards with in-place decision receipts, Message Extension Task Modules) with a shared Fluent UI v9 React SPA synced to Teams Light, Dark, and High-Contrast themes.
- **Multi-project isolation:** Imports existing local Hermes projects without moving files, binds Teams channels to isolated project contexts, manages native Hermes Kanban boards and Swarms, runs bounded multi-agent discussions, and isolates modifying tasks in dedicated Git worktrees.
- **Microsoft 365 workloads:** Scoped SharePoint document access (`Sites.Selected` with untrusted-data framing), idempotent one-way Kanban-to-Planner milestone push, and Outlook/Calendar read plus draft-only email creation.
- **Cross-surface approvals:** Standard Guardrails pause destructive actions, Git pushes, M365 writes, external messages, and privileged commands until approved from Teams or Web, synced live via SSE.
- **Platform companions and services:** Native Swift 6 menu bar companion and `launchd` service on macOS; PowerShell setup scripts and Windows Scheduled Task support on Windows; optional Docker deployment.

## Out of scope (v1)

- Replacing or forking the Hermes Agent runtime.
- Requiring paid cloud hosting, Azure Foundry, Copilot Studio, M365 Copilot, or Microsoft Agent 365 licenses.
- Creating separate Microsoft 365 user accounts per AI agent.
- Mutating Hermes internal SQLite databases directly from Node.js.
