# Hermes 365

## Summary

Hermes 365 connects a local [Hermes Agent](https://github.com/NousResearch/hermes-agent) installation on macOS or Windows to Microsoft Teams. Your existing agent profiles, models, skills, memory, Git repositories, and native Kanban boards stay on your machine. Teams acts as the chat, review, and approval surface, with `$0/month` in cloud hosting or extra Microsoft AI licenses.

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933)
![TypeScript](https://img.shields.io/badge/TypeScript-5.x%20Strict-3178C6)
![Fluent UI](https://img.shields.io/badge/Fluent%20UI-v9-0078D4)
![Teams Manifest](https://img.shields.io/badge/Teams%20Manifest-v1.19%20GA-5B5FC7)
![Platforms](https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows-blue)
![License](https://img.shields.io/badge/License-MIT-blue)

## Screenshots

### Organization overview (Teams Light theme)
![Organization Overview](docs/assets/overview-light.png)

### Agent directory (existing Hermes profiles grouped by team)
![Agent Directory](docs/assets/agents-directory.png)

### Projects and native Hermes Kanban board
![Projects and Kanban](docs/assets/projects-kanban.png)

### Approval center (Teams Dark theme)
![Approval Center in Dark Theme](docs/assets/approvals-dark.png)

## Applies to

- Microsoft Teams (Desktop, Web, Mobile: Personal Tabs, Configurable Channel Tabs, Conversational Bot, Adaptive Cards v1.5, Message Extensions)
- Microsoft Entra ID (single-tenant app registration, Teams SSO, MSAL.js v4 Nested App Authentication)
- Microsoft Graph (SharePoint Online `Sites.Selected`, Microsoft Planner one-way push, Outlook and Calendar read plus draft-only)
- Hermes Agent `v0.23.1+` running locally on macOS 14+ or Windows 11 (native or WSL2)

## Prerequisites

| Requirement | Minimum version | Purpose |
|---|---|---|
| macOS or Windows | macOS 14+ or Windows 11 | Local Hermes runtime and integration service |
| Hermes Agent | `v0.23.1` | Existing agent profiles, projects, and Kanban |
| Node.js | `22.13.0+` | Integration service (built-in `node:sqlite`) and Vite SPA |
| pnpm | `10+` | Monorepo package manager |
| Tailscale | Latest (macOS or Windows) | Free `*.ts.net` HTTPS ingress via Tailscale Funnel |
| Azure CLI (`az`) | Latest | Automated `$0/mo` Entra ID app and Azure Bot F0 setup |
| Swift (macOS only) | `6.0+` | Optional native macOS menu bar companion |

## Minimal path to awesome

### macOS (zsh / bash)

```bash
git clone <your-repo-url> hermes-365
cd hermes-365
pnpm install
pnpm build
pnpm test

cp .env.example .env
# Fill in your tenant, bot, and Hermes API key values (see docs/SETUP.md)

TEAMS_APP_ID=<app-id> BOT_APP_ID=<app-id> ENTRA_CLIENT_ID=<app-id> \
  PUBLIC_DOMAIN=<your-machine.your-tailnet.ts.net> pnpm package:teams

set -a && source .env && set +a
pnpm --filter @hermes365/integration start
```

### Windows (PowerShell 7+)

```powershell
git clone <your-repo-url> hermes-365
cd hermes-365
pnpm install
pnpm build
pnpm test

Copy-Item .env.example .env
# Fill in your tenant, bot, and Hermes API key values (see docs/SETUP.md)

$env:TEAMS_APP_ID="<app-id>"; $env:BOT_APP_ID="<app-id>"; $env:ENTRA_CLIENT_ID="<app-id>"
$env:PUBLIC_DOMAIN="<your-machine.your-tailnet.ts.net>"
pnpm package:teams

Get-Content .env | ForEach-Object { if ($_ -match "^([A-Z0-9_]+)=(.*)$") { [Environment]::SetEnvironmentVariable($matches[1], $matches[2], "Process") } }
pnpm --filter @hermes365/integration start
```

Upload `apps/teams/hermes365-teams-app.zip` in Microsoft Teams under Apps, Manage your apps, Upload a custom app.

For full walkthroughs, see the [Installation guide](docs/INSTALLATION.md) and the [Microsoft 365 setup guide](docs/SETUP.md).

## What it does

Hermes 365 reads your existing `~/.hermes/profiles/` directory without touching Hermes core or reading secret files (`.env`, `auth.json`, `vault/`). Each agent keeps its own configuration, skills, and memory, and you can switch any agent's model from the Teams UI using your registered Hermes providers.

Conversations work across both native Teams chat and the Fluent UI v9 workspace tab. The bot handles Chief of Staff DMs, `@agent` mentions, slash commands (`/status`, `/approvals`, `/projects`, `/pause`, `/resume`), Adaptive Card approvals that update in place after a decision, and Message Extensions that turn Teams messages into Kanban tasks or decision records. The shared React tab handles live SSE streaming, mid-run steering, the Execution Inspector, project Kanban boards, Kanban Swarms, and bounded multi-agent discussions.

All modifying agent tasks run in isolated Git worktrees rather than your active checkout. Destructive actions, Git pushes, SharePoint writes, and external emails pause for approval, and every inbound request is locked to your Entra tenant ID and user Object ID.

## Required permissions

| Permission | Type | Usage |
|---|---|---|
| `api://<domain>/<appId>/access_as_user` | Delegated (Custom API) | Teams SSO and MSAL NAA access to `/api/v1/*` |
| `User.Read` | Delegated (Graph) | Signed-in owner identity |
| `Sites.Selected` | Delegated / Scoped (Graph) | Read and link explicitly bound SharePoint project sites |
| `Tasks.ReadWrite` | Delegated (Graph) | One-way push of Hermes Kanban milestones to Planner |
| `Calendars.Read` | Delegated (Graph) | Read upcoming calendar events for briefings |
| `Mail.ReadWrite` | Delegated (Graph) | Create Outlook email drafts only (never auto-sends) |

## Documentation

| Document | Contents |
|---|---|
| [docs/INSTALLATION.md](docs/INSTALLATION.md) | Installing, building, and running on macOS and Windows |
| [docs/SETUP.md](docs/SETUP.md) | Microsoft 365 tenant, Entra ID, Azure Bot F0, Graph, and Teams upload |
| [ARCHITECTURE.md](ARCHITECTURE.md) | System topology, ingress boundaries, and monorepo layout |
| [docs/adr/0001-hermes-365-architecture.md](docs/adr/0001-hermes-365-architecture.md) | Architecture Decision Record (ADR-0001) |
| [SECURITY.md](SECURITY.md) | STRIDE threat model, approval guardrails, and secret boundaries |
| [DESIGN.md](DESIGN.md) | Fluent UI v9 tokens, layout, motion, and views |
| [FEATURES.md](FEATURES.md) | Scope and non-goals |
| [ROADMAP.md](ROADMAP.md) | Phased delivery status |
| [docs/PLUGIN_DEVELOPMENT.md](docs/PLUGIN_DEVELOPMENT.md) | Extending Hermes via `plugins/hermes365/` without forking core |
| [docs/MISSING_FEATURES_AND_BACKLOG.md](docs/MISSING_FEATURES_AND_BACKLOG.md) | Post-`v0.1.0` backlog |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Contribution rules |

## Version history

| Version | Date | Notes |
|---|---|---|
| `0.1.0` | December 2026 | Initial release covering Phases 0 through 6, GA Teams Manifest `v1.19`, macOS companion, and Windows support. |

## Disclaimer

THIS CODE IS PROVIDED AS IS WITHOUT WARRANTY OF ANY KIND, EITHER EXPRESS OR IMPLIED, INCLUDING ANY IMPLIED WARRANTIES OF FITNESS FOR A PARTICULAR PURPOSE, MERCHANTABILITY, OR NON-INFRINGEMENT.

Hermes 365 is an independent open-source project and is not affiliated with Microsoft Corporation or Nous Research. Review [SECURITY.md](SECURITY.md) before connecting local agents to external messaging platforms.
