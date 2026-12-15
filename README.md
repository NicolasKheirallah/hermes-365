# Hermes 365: Teams workspace for a local Hermes Agent organization

## Summary

Hermes 365 connects a local [Hermes Agent](https://github.com/NousResearch/hermes-agent) installation on macOS or Windows to Microsoft Teams. Your existing agent profiles, models, skills, memory, Git repositories, and native Kanban boards stay on your machine. Teams is the chat, review, and approval surface. Fixed cloud cost is `$0/month`. No Microsoft 365 Copilot, Copilot Studio, Azure Foundry, or Agent 365 license is required.

The solution ships a personal tab, a configurable channel tab, a single conversational bot, Adaptive Card approvals, and message extensions. The tabs and the standalone web app share one Fluent UI v9 React codebase. A local Node.js integration service sits between Teams and the Hermes gateway and never exposes the raw gateway.

![Organization overview in the Teams Light theme](assets/screenshot.png)

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933)
![TypeScript](https://img.shields.io/badge/TypeScript-5.x%20strict-3178C6)
![Fluent UI](https://img.shields.io/badge/Fluent%20UI-v9-0078D4)
![Teams Manifest](https://img.shields.io/badge/Teams%20manifest-v1.22-5B5FC7)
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
- [Disclaimer](#disclaimer).

## Compatibility

![Node.js 22.13+](https://img.shields.io/badge/Node.js-22.13%2B-green.svg)
![pnpm 10+](https://img.shields.io/badge/pnpm-10%2B-orange.svg)
![Teams manifest 1.22](https://img.shields.io/badge/Teams%20manifest-1.22-blueviolet.svg)
![Hermes Agent 0.23.1+](https://img.shields.io/badge/Hermes%20Agent-0.23.1%2B-lightgrey.svg)

## Applies to

- Microsoft Teams on desktop, web, and mobile: personal tab, configurable channel tab, conversational bot. It also covers Adaptive Cards v1.5 and message extensions.
- Microsoft Entra ID: single-tenant app registration, Teams SSO, MSAL.js Nested App Authentication.
- Microsoft Graph: SharePoint Online `Sites.Selected`, Planner one-way push, Outlook and Calendar read plus draft-only.
- Hermes Agent `v0.23.1` or later, running locally on macOS 14+ or Windows 11 (native or WSL2).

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

One interactive, idempotent wizard does the whole deployment. It covers prerequisites and Hermes gateway wiring. That wiring includes syncing the API key into every profile. It also covers Tailscale Funnel, Entra app + Azure Bot provisioning, `.env`, build, and background service. It finishes with the Teams package and live verification:

```bash
git clone https://github.com/NicolasKheirallah/hermes-365.git
cd hermes-365
./scripts/setup.sh        # macOS/Linux/WSL2 (Windows: .\scripts\setup.ps1)
```

It works even before `pnpm install`. It asks only what it cannot detect, with smart defaults. Press Enter to accept them. It is safe to re-run. Completed stages detect existing state and verify instead of redoing work. Useful variants: `pnpm setup --dry-run` (preview, changes nothing), `pnpm setup --yes` (no prompts), `pnpm setup --mode loopback` (local-only trial, no Azure). Prefer a graphical interface? After `pnpm install`, `pnpm setup:ui` opens the same wizard in your browser. It has a flat, dark-first tool interface. It stays loopback-only with a per-launch token. It shows live stage progress and streamed output. Walkthrough with screenshots: [docs/setup-wizard.md](docs/setup-wizard.md).

Only two things stay manual. Microsoft requires a human in a browser for them. Signing in stays manual: `az login` and Tailscale/Funnel approval. The wizard opens the pages for you. Uploading the generated `apps/teams/hermes365-teams-app.zip` in Teams also stays manual. In Teams, use Apps → Manage your apps → Upload a custom app. The wizard ends with those exact steps and a full health report.

Prefer doing everything by hand? The [Installation guide](docs/INSTALLATION.md) and [Microsoft 365 setup guide](docs/SETUP.md) document every step the wizard automates for both operating systems.

## Features

### Teams surfaces

- Personal tab with Home, Chief of Staff, Projects, Kanban, Agents, Capabilities, Approvals, Knowledge, Automations, Notifications, Diagnostics, and a deep-linkable Runs view.
- Channel tab that resolves the Teams channel to a Hermes project.
- One bot for the whole organization, with `@agent` routing and the commands `/status`, `/approvals`, `/projects`, `/skills`, `/pause`, `/resume`, `/help`, `/agent <slug> <prompt>`, and `/<skill-slug> <prompt>`.
- Adaptive Cards for approvals, clarification questions, proposals, and pull request reviews, updated in place after a decision.
- Message extensions that turn a Teams message into a Kanban task or a decision record.

### Hermes integration

- Profile discovery from `~/.hermes/profiles/` without reading `.env`, `auth.json`, or `vault/`.
- Live streaming runs with steering, stop, clarification, and a collapsible Execution Inspector.
- It includes session history with search (title filter + message content in the first 10 sessions per agent), rename, fork, model lock, and delete. Multi-turn context stays isolated per session.
- Per-agent model switching limited to providers you have registered.
- Skills and toolsets browser with `SKILL.md` preview and `/` autocomplete in chat.
- Read and edit `MEMORY.md` and `USER.md`, and browse artifacts, with path containment checks.
- Chief of Staff selection stored in SQLite, never in Hermes configuration.
- Existing Hermes projects fetched automatically, native Kanban boards with a full task drawer (edit, assign/reassign, comment, decompose, link/unlink dependencies, schedule/block/unblock, promote, claim/reclaim, specify, set-model override, archive, attachments, worker log/context, and notify subscriptions), board diagnostics and dispatch, batch complete/archive, worktrees with diff inspector, and bounded multi-agent discussions.

### Microsoft 365

- SharePoint document listing and Markdown publishing for bound project sites.
- Planner one-way push of Kanban tasks.
- Calendar read and Outlook draft creation (drafts are never sent automatically).

### Security and operations

- Fail-closed Entra JWT and Bot Framework JWT validation, tenant and user allowlists, replay protection.
- Single-use approval nonces bound to a payload hash.
- Audit log, SQLite WAL storage with atomic hot backups on a schedule (with pruning, integrity surfaced on health), staged restore with rollback, RBAC principal management, `/system/metrics` with threshold alerts, an external-change watcher for Hermes-side edits, and persisted suspended-delivery retries with dead-lettering.
- The macOS menu bar companion provides Keychain, `launchd`, inline approvals, and logs. Windows also gets a tray script and scheduled task.

### Out of scope

- Replacing or forking the Hermes Agent runtime; paid cloud hosting, Azure Foundry, Copilot Studio, M365 Copilot, or Microsoft Agent 365 licenses; separate Microsoft 365 accounts per agent; mutating Hermes internal SQLite databases directly from Node.js.
- The UI is English-only in v1 (single-owner local-first deployment). No i18n framework is bundled.
- Some exported adapter helpers are library surface for future/external producers, not wired into Hermes 365's own flows yet: six Adaptive Card builders in `packages/teams-adapter` (task-assignment, execution-progress, architecture-proposal, PR-review, milestone-completion, blocker-escalation) and two room-grant gateway methods in `packages/hermes-client`. Tests exercise them where applicable; they are not dead code.

## Screenshots

Every page and main function, captured from the standalone web app against fixture data (no live tenant involved). Re-capture after UI changes with `pnpm build && npx tsx scripts/docs-screenshots.ts`. Every page is also captured in the dark theme (`<page>-dark.png`) and the mobile Teams pane (`<page>-mobile.png`) in [docs/assets](docs/assets/).

### Pages

| Home | Chief of Staff |
|---|---|
| ![Home](docs/assets/home.png)<br><br>**Home** — brief your Chief of Staff; agents, skills, active runs, and what is waiting on you at a glance. | ![Chief of Staff](docs/assets/chief.png)<br><br>**Chief of Staff** — conversation with streaming runs, sessions, and the execution inspector. |

| Agent conversation | Projects |
|---|---|
| ![Agent conversation](docs/assets/conversation.png)<br><br>**Agent conversation** — per-agent chat with sessions, model switching, and `/` skill autocomplete. | ![Projects](docs/assets/projects.png)<br><br>**Projects** — Hermes projects with channel binding and per-project Kanban boards. |

| Kanban | Agent directory |
|---|---|
| ![Kanban](docs/assets/kanban.png)<br><br>**Kanban** — the native Hermes board for the selected project. | ![Agent directory](docs/assets/agents.png)<br><br>**Agents** — profile directory grouped by section, with live status. |

| Capabilities | Approvals |
|---|---|
| ![Capabilities](docs/assets/capabilities.png)<br><br>**Capabilities** — skills and toolsets browser with `SKILL.md` preview. | ![Approvals](docs/assets/approvals.png)<br><br>**Approvals** — guardrail approvals from Teams or web, synced live via SSE. |

| Knowledge & Microsoft 365 | Automations |
|---|---|
| ![Knowledge and Microsoft 365](docs/assets/knowledge.png)<br><br>**Knowledge** — decision log, SharePoint publishing, and Outlook executive briefings. | ![Automations](docs/assets/automations.png)<br><br>**Automations** — scheduled Hermes jobs: edit, pause, run, delete. |

| Notifications | Settings & Diagnostics |
|---|---|
| ![Notifications](docs/assets/notifications.png)<br><br>**Notifications** — audit/activity feed for approvals and runs. | ![Settings and Diagnostics](docs/assets/diagnostics.png)<br><br>**Settings & Diagnostics** — appearance, principals, backups, and operator metrics. |

| Run details | Channel configuration |
|---|---|
| ![Run details](docs/assets/runs.png)<br><br>**Run details** — deep-link landing page for one run: output, usage, and status. | ![Channel configuration](docs/assets/channel-config.png)<br><br>**Channel configuration** — bind a Teams channel tab to a Hermes project. |

### Functions

| Command palette | Model picker |
|---|---|
| ![Command palette](docs/assets/command-palette.png)<br><br>**Command palette** — `⌘K` fuzzy-jump to views, agents, and actions. | ![Model picker](docs/assets/model-picker.png)<br><br>**Model picker** — switch an agent's model among its registered Hermes providers. |

| Kanban task drawer | SharePoint browser |
|---|---|
| ![Kanban task drawer](docs/assets/kanban-task.png)<br><br>**Kanban task drawer** — edit, move, assign, comment, decompose, and review actions. | ![SharePoint browser](docs/assets/knowledge-sharepoint.png)<br><br>**SharePoint browser** — folders and documents in the bound project site, with Markdown publishing. |

| Keyboard shortcuts | Approvals (dark theme) |
|---|---|
| ![Keyboard shortcuts](docs/assets/shortcuts-dialog.png)<br><br>**Keyboard shortcuts** — the `?` dialog listing every shell shortcut. | ![Approval center in the dark theme](docs/assets/approvals-dark.png)<br><br>**Approvals, dark theme** — every page ships light, dark, and high-contrast themes synced to Teams. |

### Mobile Teams pane

| Home (mobile) | Diagnostics (mobile) |
|---|---|
| ![Home in the mobile pane](docs/assets/home-mobile.png)<br><br>**Home, mobile pane** — the 375px Teams pane layout. | ![Diagnostics in the mobile pane](docs/assets/diagnostics-mobile.png)<br><br>**Diagnostics, mobile pane** — every page above has a `-mobile.png` capture alongside it in [docs/assets](docs/assets/). |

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
| [docs/setup-wizard.md](docs/setup-wizard.md) | Interactive setup wizard (`pnpm setup:ui`) guided Entra/Bot/tunnel provisioning |
| [docs/SETUP.md](docs/SETUP.md) | Tenant, Entra ID, Azure Bot F0, Graph, and Teams upload |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Topology, ingress boundaries, monorepo layout |
| [docs/adr/0001-hermes-365-architecture.md](docs/adr/0001-hermes-365-architecture.md) | ADR-0001 |
| [SECURITY.md](SECURITY.md) | Threat model, approval guardrails, secret boundaries |
| [DESIGN.md](DESIGN.md) | Fluent UI v9 tokens, layout, motion |
| [docs/PLUGIN_DEVELOPMENT.md](docs/PLUGIN_DEVELOPMENT.md) | Extending Hermes through `plugins/hermes365/` |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Contribution rules |

## Testing

| Command | What it proves |
|---|---|
| `pnpm test` | Mocked unit and contract tests (Vitest). These do not validate a real Microsoft 365 tenant. |
| `pnpm test:live` | Smoke checks against your running service and real local Hermes gateway |
| `cd apps/macos && swift test` | macOS companion unit tests |

Flows that need a real tenant (Teams SSO, bot delivery, Graph calls) are verified manually. The setup guide lists them at [docs/SETUP.md](docs/SETUP.md).

## Help

Open an [issue](https://github.com/NicolasKheirallah/hermes-365/issues) for bugs or questions. Include your Hermes version, operating system, and the output of `pnpm test:live`. Remove tenant IDs and tokens first.

## Disclaimer

**THIS CODE IS PROVIDED _AS IS_ WITHOUT WARRANTY OF ANY KIND, EITHER EXPRESS OR IMPLIED, INCLUDING ANY IMPLIED WARRANTIES OF FITNESS FOR A PARTICULAR PURPOSE, MERCHANTABILITY, OR NON-INFRINGEMENT.**

Hermes 365 is an independent open-source project. It is not affiliated with Microsoft Corporation or Nous Research. Review [SECURITY.md](SECURITY.md) before connecting local agents to external messaging platforms.

<img src="https://m365-visitor-stats.azurewebsites.net/pnp/teams-dev-samples/samples/tab-bot-hermes-365" />
