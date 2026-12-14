# Hermes 365: Teams workspace for a local Hermes Agent organization

## Summary

Hermes 365 connects a local [Hermes Agent](https://github.com/NousResearch/hermes-agent) installation on macOS or Windows to Microsoft Teams. Your existing agent profiles, models, skills, memory, Git repositories, and native Kanban boards stay on your machine. Teams is the chat, review, and approval surface. Fixed cloud cost is `$0/month`, and no Microsoft 365 Copilot, Copilot Studio, Azure Foundry, or Agent 365 license is required.

The solution ships a personal tab, a configurable channel tab, a single conversational bot, Adaptive Card approvals, and message extensions. The tabs and the standalone web app share one Fluent UI v9 React codebase. A local Node.js integration service sits between Teams and the Hermes gateway and never exposes the raw gateway.

![Organization overview in the Teams Light theme](assets/screenshot.png)

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933)
![TypeScript](https://img.shields.io/badge/TypeScript-5.x%20strict-3178C6)
![Fluent UI](https://img.shields.io/badge/Fluent%20UI-v9-0078D4)
![Teams Manifest](https://img.shields.io/badge/Teams%20manifest-v1.19-5B5FC7)
![Platforms](https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows-blue)
![License](https://img.shields.io/badge/License-MIT-blue)

## Contents

- [Compatibility](#compatibility)
- [Applies to](#applies-to)
- [Prerequisites](#prerequisites)
- [Version history](#version-history)
- [Minimal path to awesome](#minimal-path-to-awesome)
- [Features](#features)
- [Screenshots](#screenshots)
- [Required permissions](#required-permissions)
- [Architecture at a glance](#architecture-at-a-glance)
- [Documentation](#documentation)
- [Testing](#testing)
- [Help](#help)
- [Disclaimer](#disclaimer)

## Compatibility

![Node.js 22.13+](https://img.shields.io/badge/Node.js-22.13%2B-green.svg)
![pnpm 10+](https://img.shields.io/badge/pnpm-10%2B-orange.svg)
![Teams manifest 1.19](https://img.shields.io/badge/Teams%20manifest-1.19-blueviolet.svg)
![Hermes Agent 0.23.1+](https://img.shields.io/badge/Hermes%20Agent-0.23.1%2B-lightgrey.svg)

## Applies to

- Microsoft Teams on desktop, web, and mobile: personal tab, configurable channel tab, conversational bot, Adaptive Cards v1.5, message extensions
- Microsoft Entra ID: single-tenant app registration, Teams SSO, MSAL.js Nested App Authentication
- Microsoft Graph: SharePoint Online `Sites.Selected`, Planner one-way push, Outlook and Calendar read plus draft-only
- Hermes Agent `v0.23.1` or later, running locally on macOS 14+ or Windows 11 (native or WSL2)

## Prerequisites

| Requirement | Minimum | Purpose |
|---|---|---|
| Microsoft 365 tenant | Custom app sideloading enabled for you | Upload the Teams app package |
| macOS or Windows | macOS 14+ or Windows 11 | Hosts Hermes and the integration service |
| Hermes Agent | `v0.23.1` with `api_server` enabled on `127.0.0.1:8642` | Existing profiles, projects, and Kanban |
| Node.js | `22.13.0+` | Integration service (built-in `node:sqlite`) and Vite build |
| pnpm | `10+` | Monorepo package manager |
| Tailscale | Latest | Free `*.ts.net` HTTPS ingress through Funnel |
| Azure CLI (`az`) | Latest | Entra app registration and Azure Bot F0 |
| Swift (macOS only, optional) | `6.0+` | Menu bar companion |

## Version history

| Version | Date | Comments |
|---|---|---|
| 0.1.0 | December 2026 | Initial release: Teams personal and channel tabs, bot, Adaptive Card approvals, message extensions, Chief of Staff selection, session history, skills, memory and artifacts browser, Kanban task drawer, M365 panels, macOS companion, Windows tray script |

## Minimal path to awesome

1. Clone and build.

   ```bash
   git clone https://github.com/NicolasKheirallah/hermes-365.git
   cd hermes-365
   pnpm install
   pnpm build
   pnpm test
   ```

2. Create `.env` from the template and fill in your tenant, bot, and Hermes values. See [docs/SETUP.md](docs/SETUP.md) for how to obtain each one.

   ```bash
   cp .env.example .env
   ```

3. Expose the service over HTTPS with Tailscale Funnel.

   ```bash
   ./infrastructure/tailscale/setup-funnel.sh
   ```

   On Windows use `infrastructure/tailscale/setup-funnel.ps1`.

4. Build the Teams app package.

   ```bash
   TEAMS_APP_ID=<app-id> BOT_APP_ID=<app-id> ENTRA_CLIENT_ID=<app-id> \
     PUBLIC_DOMAIN=<machine.tailnet.ts.net> pnpm package:teams
   ```

   On Windows PowerShell set the same variables with `$env:NAME="value"` and run `pnpm package:teams`.

5. Start the integration service.

   ```bash
   set -a && source .env && set +a
   pnpm --filter @hermes365/integration start
   ```

6. In Teams, open Apps, Manage your apps, Upload a custom app, and select `apps/teams/hermes365-teams-app.zip`.

7. Verify the running stack.

   ```bash
   pnpm test:live
   ```

The [Installation guide](docs/INSTALLATION.md) and the [Microsoft 365 setup guide](docs/SETUP.md) cover every step in detail for both operating systems.

## Features

### Teams surfaces

- Personal tab with Home, Chief of Staff, Projects, Agents, Capabilities, Approvals, Knowledge, Automations, Notifications, and Diagnostics
- Channel tab that resolves the Teams channel to a Hermes project
- One bot for the whole organization, with `@agent` routing and the commands `/status`, `/approvals`, `/projects`, `/skills`, `/pause`, `/resume`, `/agent <slug> <prompt>`, and `/<skill-slug> <prompt>`
- Adaptive Cards for approvals, clarification questions, proposals, and pull request reviews, updated in place after a decision
- Message extensions that turn a Teams message into a Kanban task or a decision record

### Hermes integration

- Profile discovery from `~/.hermes/profiles/` without reading `.env`, `auth.json`, or `vault/`
- Live streaming runs with steering, stop, clarification, and a collapsible Execution Inspector
- Session history with search, fork, and delete, and multi-turn context that stays isolated per session
- Per-agent model switching limited to providers you have registered
- Skills and toolsets browser with `SKILL.md` preview and `/` autocomplete in chat
- Read and edit `MEMORY.md` and `USER.md`, and browse artifacts, with path containment checks
- Chief of Staff selection stored in SQLite, never in Hermes configuration
- Existing Hermes projects fetched automatically, native Kanban boards, task drawer (assign, comment, decompose), worktrees, and bounded multi-agent discussions

### Microsoft 365

- SharePoint document listing and Markdown publishing for bound project sites
- Planner one-way push of Kanban tasks
- Calendar read and Outlook draft creation (drafts are never sent automatically)

### Security and operations

- Fail-closed Entra JWT and Bot Framework JWT validation, tenant and user allowlists, replay protection
- Single-use approval nonces bound to a payload hash
- Audit log, SQLite WAL storage with hot backup, RBAC principal management
- macOS menu bar companion with Keychain, `launchd`, inline approvals, and logs; Windows tray script and scheduled task

## Screenshots

| Agent directory | Projects and Kanban |
|---|---|
| ![Agent directory](docs/assets/agents-directory.png) | ![Projects and Kanban](docs/assets/projects-kanban.png) |

| Approval center (Dark theme) |
|---|
| ![Approval center](docs/assets/approvals-dark.png) |

## Required permissions

| Permission | Type | Usage |
|---|---|---|
| `api://<domain>/<appId>/access_as_user` | Delegated (custom API) | Teams SSO access to `/api/v1/*` |
| `User.Read` | Delegated (Graph) | Signed-in owner identity |
| `Sites.Selected` | Delegated (Graph) | Read and link explicitly bound SharePoint sites |
| `Tasks.ReadWrite` | Delegated (Graph) | Push Kanban tasks to Planner |
| `Calendars.Read` | Delegated (Graph) | Upcoming events for briefings |
| `Mail.ReadWrite` | Delegated (Graph) | Create Outlook drafts only |

## Architecture at a glance

```text
Microsoft Teams (desktop, web, mobile)
  -> Azure Bot F0 + Entra ID (SSO)
  -> Tailscale Funnel (HTTPS)
  -> Hermes 365 integration service   127.0.0.1:3978
  -> Hermes gateway (loopback only)   127.0.0.1:8642
  -> Existing profiles, projects, skills, memory, Git repositories
```

The raw Hermes gateway, the SQLite database, and the loopback diagnostics port (`3979`) are never published. See [ARCHITECTURE.md](ARCHITECTURE.md) and [SECURITY.md](SECURITY.md).

## Documentation

| Document | Contents |
|---|---|
| [docs/INSTALLATION.md](docs/INSTALLATION.md) | Install, build, and run on macOS and Windows |
| [docs/SETUP.md](docs/SETUP.md) | Tenant, Entra ID, Azure Bot F0, Graph, and Teams upload |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Topology, ingress boundaries, monorepo layout |
| [docs/adr/0001-hermes-365-architecture.md](docs/adr/0001-hermes-365-architecture.md) | ADR-0001 |
| [SECURITY.md](SECURITY.md) | Threat model, approval guardrails, secret boundaries |
| [DESIGN.md](DESIGN.md) | Fluent UI v9 tokens, layout, motion |
| [FEATURES.md](FEATURES.md) | Scope and non-goals |
| [ROADMAP.md](ROADMAP.md) | Delivery status |
| [docs/PLUGIN_DEVELOPMENT.md](docs/PLUGIN_DEVELOPMENT.md) | Extending Hermes through `plugins/hermes365/` |
| [docs/MISSING_FEATURES_AND_BACKLOG.md](docs/MISSING_FEATURES_AND_BACKLOG.md) | Backlog after `0.1.0` |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Contribution rules |

## Testing

| Command | What it proves |
|---|---|
| `pnpm test` | Mocked unit and contract tests (Vitest). These do not validate a real Microsoft 365 tenant. |
| `pnpm test:live` | Smoke checks against your running service and real local Hermes gateway |
| `cd apps/macos && swift test` | macOS companion unit tests |

Flows that need a real tenant (Teams SSO, bot delivery, Graph calls) are verified manually. [docs/SETUP.md](docs/SETUP.md) lists them.

## Help

Open an [issue](https://github.com/NicolasKheirallah/hermes-365/issues) for bugs or questions. Include your Hermes version, operating system, and the output of `pnpm test:live`. Remove tenant IDs and tokens first.

## Disclaimer

**THIS CODE IS PROVIDED _AS IS_ WITHOUT WARRANTY OF ANY KIND, EITHER EXPRESS OR IMPLIED, INCLUDING ANY IMPLIED WARRANTIES OF FITNESS FOR A PARTICULAR PURPOSE, MERCHANTABILITY, OR NON-INFRINGEMENT.**

Hermes 365 is an independent open-source project. It is not affiliated with Microsoft Corporation or Nous Research. Review [SECURITY.md](SECURITY.md) before connecting local agents to external messaging platforms.

<img src="https://m365-visitor-stats.azurewebsites.net/pnp/teams-dev-samples/samples/tab-bot-hermes-365" />
