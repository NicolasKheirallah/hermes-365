# Microsoft 365 and Teams setup guide

This guide walks through configuring Microsoft Entra ID, Azure Bot Service (F0 Free), and least-privilege Microsoft Graph permissions. It also covers the Teams app package. All steps work from macOS, Linux, or Windows PowerShell using the Azure CLI (`az`).

> **The setup wizard automates this whole guide.** Run `pnpm setup` (or `./scripts/setup.sh` / `.\scripts\setup.ps1`). Stages 4–5 detect your Tailscale domain, run `az login` if needed, and find-or-create the resource group, Entra app, and service principal. They apply both Graph patches below. They create the Bot F0 + Teams channel. They mint the client secret directly into `.env`. They optionally add Graph permissions + admin consent. Stage 7 builds the Teams package. Everything below remains as the manual reference. It also shows exactly what the wizard did.

## 1. Cost breakdown

| Component | Service | Monthly cost |
|---|---|---:|
| Agent runtime | Local Hermes Agent (`v0.23.1+`) | `$0` |
| Integration service and SQLite | Local Node.js (`launchd` or Windows Scheduled Task) | `$0` |
| Public HTTPS ingress | Tailscale Funnel (`*.ts.net`) | `$0` |
| Teams bot registration | Azure Bot Service (`F0` Free SKU) | `$0` |
| Identity and SSO | Single-tenant Microsoft Entra ID app | `$0` |
| Extra AI licenses | None required | `$0` |

## 2. Provision Entra ID and Azure Bot F0

### Step 2.1: Sign in and read your Tenant ID and Owner Object ID

```bash
az login
TENANT_ID=$(az account show --query tenantId -o tsv)
OWNER_OID=$(az ad signed-in-user show --query id -o tsv)
```

In Windows PowerShell.
```powershell
az login
$TENANT_ID = az account show --query tenantId -o tsv
$OWNER_OID = az ad signed-in-user show --query id -o tsv
```

### Step 2.2: Create the resource group and single-tenant Entra app

```bash
az group create --name rg-hermes365 --location westeurope

APP_ID=$(az ad app create --display-name "Hermes 365" --sign-in-audience AzureADMyOrg --query appId -o tsv)
OBJ_ID=$(az ad app show --id "$APP_ID" --query id -o tsv)
az ad sp create --id "$APP_ID"
```

### Step 2.3: Configure Nested App Authentication (NAA) and `access_as_user`

Microsoft Graph rejects referencing a new scope ID inside `preAuthorizedApplications` in the same PATCH request. Run these as two calls.

```bash
DOMAIN="<your-machine>.<your-tailnet>.ts.net"
SCOPE_ID="a1e7c9b0-54d2-4f88-9c31-7f4e2a1b6d01"

# Patch 1: identifierUris, SPA/NAA redirect URIs, and access_as_user scope
az rest --method PATCH \
  --uri "https://graph.microsoft.com/v1.0/applications/${OBJ_ID}" \
  --headers "Content-Type=application/json" \
  --body "{
    \"identifierUris\": [\"api://${DOMAIN}/${APP_ID}\"],
    \"spa\": {
      \"redirectUris\": [
        \"https://${DOMAIN}/app/\",
        \"http://localhost:5173/app/\",
        \"http://127.0.0.1:3978/app/\",
        \"http://localhost:3978/app/\",
        \"brk-multihub://${DOMAIN}\"
      ]
    },
    \"api\": {
      \"requestedAccessTokenVersion\": 2,
      \"oauth2PermissionScopes\": [
        {
          \"id\": \"${SCOPE_ID}\",
          \"adminConsentDescription\": \"Allow Hermes 365 Teams client to access your local integration service.\",
          \"adminConsentDisplayName\": \"Access Hermes 365 as user\",
          \"isEnabled\": true,
          \"type\": \"User\",
          \"userConsentDescription\": \"Allow Hermes 365 to act on your behalf.\",
          \"userConsentDisplayName\": \"Access Hermes 365\",
          \"value\": \"access_as_user\"
        }
      ]
    }
  }"

# Patch 2: pre-authorize Teams Desktop/Mobile, Teams Web, and M365 Web
az rest --method PATCH \
  --uri "https://graph.microsoft.com/v1.0/applications/${OBJ_ID}" \
  --headers "Content-Type=application/json" \
  --body "{
    \"api\": {
      \"preAuthorizedApplications\": [
        { \"appId\": \"1fec8e78-bce4-4aaf-ab1b-5451cc387264\", \"delegatedPermissionIds\": [\"${SCOPE_ID}\"] },
        { \"appId\": \"5e3ce6c0-2b1f-4285-8d4b-75ee78787346\", \"delegatedPermissionIds\": [\"${SCOPE_ID}\"] },
        { \"appId\": \"4765445b-32c6-49b0-83e6-1d93765276ca\", \"delegatedPermissionIds\": [\"${SCOPE_ID}\"] }
      ]
    }
  }"
```

### Step 2.4: Create the bot client secret

```bash
az ad app credential reset --id "$APP_ID" --append --display-name "hermes365-local" --years 2 --query password -o tsv
```

Save this value as `BOT_APP_PASSWORD` in `.env` (or macOS Keychain). Never commit `.env` to Git.

### Step 2.5: Create the free Azure Bot F0 and enable Teams

```bash
az bot create \
  --resource-group rg-hermes365 \
  --name hermes365-bot \
  --app-type SingleTenant \
  --appid "$APP_ID" \
  --tenant-id "$TENANT_ID" \
  --sku F0 \
  --endpoint "https://${DOMAIN}/api/messages"

az bot msteams create --resource-group rg-hermes365 --name hermes365-bot
```

## 3. Optional Microsoft Graph permissions

In Microsoft Entra admin center, open App registrations, Hermes 365, API permissions, and Add a permission. Add Microsoft Graph (Delegated) permissions. Add only the workloads you use.

| Workload | Permission | Guardrail |
|---|---|---|
| Core identity | `User.Read` | Identifies the signed-in owner |
| SharePoint Online | `Sites.Selected` | Scoped to bound project sites; retrieved text is framed as untrusted data |
| Microsoft Planner | `Tasks.ReadWrite` | One-way push from Hermes Kanban to Planner |
| Outlook Calendar | `Calendars.Read` | Read-only context for briefings |
| Outlook Mail | `Mail.ReadWrite` | Draft-only (`POST /me/messages`); never calls `/sendMail` |

Click Grant admin consent for your tenant.

> **Server-side activity-feed pings:** approval and lifecycle notifications are sent by the integration service using the *bot* app registration's credentials (application permission `TeamsActivity.Send.User` via resource-specific consent, or admin-consented `TeamsActivity.Send`). Grant that permission on the **bot app** (`BOT_APP_ID`), not only the tab app. A startup warning (`teams.activity_fire_app_identity_mismatch`) fires when the two app ids differ. The Teams manifest declares 6 activity types (`taskCreated`, `approvalRequired`, `runCompleted`, `runFailed`, `blockerEscalated`, `discussionDecision`) under `activities.activityTypes`. (The wizard uses a single app registration for tab + bot by default, which avoids the mismatch.)

### 3.1 Optional: Microsoft Work IQ, Extended Graph Scopes & Entra Agent ID

Hermes 365 works at `$0/mo` with standard M365 Graph permissions. To enable optional advanced capabilities:

- **Microsoft Work IQ (Copilot Credits, PAYG):**
  1. In Entra ID → App registrations → API permissions, add delegated permission `api://workiq.svc.cloud.microsoft/WorkIQAgent.Ask` and click **Grant admin consent**.
  2. Set `WORKIQ_ENABLED=true` in `.env` and restart the integration service.
- **Teams Meeting Transcripts & Copilot AI Insights:**
  - Grant delegated `OnlineMeetings.Read` and `OnlineMeetingTranscript.Read.All` (works without a Copilot license; enable tenant access via `Set-CsTeamsMeetingConfiguration -EnableGraphTranscriptAccess $true`).
  - For Copilot Intelligent Recap, additionally grant `OnlineMeetingAiInsight.Read.All`.
- **Extended M365 Productivity Scopes (incremental consent):**
  - `Mail.Read` (inbox triage), `Calendars.Read.Shared` / `Calendars.ReadWrite` (slot finding + confirmed event creation), `People.Read`, `Presence.Read` / `Presence.Read.All` (presence-aware notification deferral), `Notes.Read` (OneNote), `ChannelMessage.Read.All` / `Chat.Read` (Teams context), `Files.Read.All` (Copilot Retrieval/Search), `ExternalConnection.Read.All` / `ExternalItem.ReadWrite.OwnedBy` (Copilot Connectors).
- **Microsoft Entra Agent ID (Autonomous Background Graph Access & Webhook Renewal):**
  - Provision an Entra Agent Identity Blueprint + Agent Identity and configure `ENTRA_AGENT_BLUEPRINT_ID`, `ENTRA_AGENT_IDENTITY_ID`, and `ENTRA_AGENT_FIC_ASSERTION_PATH` (preferred over `ENTRA_AGENT_CLIENT_SECRET`) in `.env`.

## 4. Package and upload the Teams app

Build `apps/teams/hermes365-teams-app.zip`. It works on macOS, Linux, and Windows.

```bash
TEAMS_APP_ID="$APP_ID" BOT_APP_ID="$APP_ID" ENTRA_CLIENT_ID="$APP_ID" \
  PUBLIC_DOMAIN="$DOMAIN" pnpm package:teams
```

Upload `apps/teams/hermes365-teams-app.zip` in either:
- **Teams Admin Center:** Teams apps, Manage apps, Actions, Upload new app.
- **Teams Client (sideloading):** Apps, Manage your apps, Upload an app, Upload a custom app.

To bind a project channel, open any Teams channel. Click `+` (Add a tab). Pick Hermes 365. Select the project in `/app/channel-config`. Click Save.

## 5. Updating your public domain later

- macOS / Linux / WSL2: `./scripts/update-public-domain.sh <new-domain.ts.net>`.
- Windows PowerShell: `.\scripts\update-public-domain.ps1 -NewDomain <new-domain.ts.net>`.

## 6. Backup and recovery

Trigger a hot SQLite backup anytime via `POST /api/v1/system/backup`. Use the Diagnostics tab with the owner role. It keeps the newest 14 files in `~/.hermes365/backups/`. Or use `sqlite3 ~/.hermes365/hermes365.db ".backup ~/hermes365-backup.db"`. To halt all autonomous Hermes cron and Kanban dispatch immediately, click Pause in the workspace top bar or run `hermes pause`.

**Restore a backup (staged swap).** Pick the backup in the Diagnostics tab (backups list). Or call `POST /api/v1/system/restore`. Use the owner role. Set `confirmed: true`. The endpoint returns 428 without it. Staging integrity-probes the file. It copies it to `hermes365.db.restore-pending` next to the live DB. Nothing changes until restart.

 Restart the integration service. Startup re-verifies the staged file's integrity. It moves the current database (+WAL) aside to `backups/hermes365-pre-restore-<stamp>.db`. It renames the staged file in. Corrupt or unreadable staged files are rejected and deleted. The source backup always stays.

 Confirm `GET http://127.0.0.1:3979/local/diagnostics` (loopback, token-protected) reports `dbIntegrity.ok: true`. **Roll back** by staging that pre-restore snapshot the same way and restarting again. Emergency manual fallback. Stop the service. Verify the backup with `sqlite3 ~/.hermes365/backups/hermes365-<stamp>.db "PRAGMA integrity_check;"`. It must return `ok`. Swap the files by hand. Delete stale `hermes365.db-wal`/`-shm` sidecars. WAL replay then cannot resurrect pre-restore state. Restart the service.

## 7. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `Schema validation failed at 'nestedAppAuthInfo'` | Template targets manifest schema `1.25` (GA schema defines `nestedAppAuthInfo` and `supportsChannelFeatures`); older/preview-era validation behaved differently | Keep `manifestVersion: "1.25"` and `webApplicationInfo.nestedAppAuthInfo` in `apps/teams/manifest.template.json`; see `docs/adr/0001` for the validation history. |
| `Update your manifest to include supportsChannelFeatures=tier1` | Required for channel-capable Teams apps | Keep `"supportsChannelFeatures": "tier1"` in `manifest.template.json`. |
| Unstyled HTML or black text in Teams tab | CSP blocking Fluent UI v9 Griffel `<style>` tags | Ensure `style-src 'self' 'unsafe-inline'` is set in `services/integration/src/app.ts`. |
| `HTTP 401` on `/p/<profile>/v1/runs` | Profile `.env` missing matching `API_SERVER_KEY` | Add the same `API_SERVER_KEY` to `~/.hermes/profiles/<slug>/.env`. |
| `hermes.gatewayReachable: false` | Local Hermes `api_server` disabled | Set `API_SERVER_ENABLED=true`, `API_SERVER_HOST=127.0.0.1`, `API_SERVER_PORT=8642` in `~/.hermes/.env` and run `hermes gateway restart`. |
| `403 Forbidden` on `/api/v1/*` or `/api/messages` | Caller tenant or user OID not in allowlist | Add your Entra Object ID to `ALLOWED_USER_OIDS` in `.env` and restart. |
| Funnel URL returns `502` / connection refused on `/readyz` | Integration service not running (Tailscale Funnel has no origin to proxy to) | Check supervision state — `launchctl print gui/$(id -u)/com.hermes365.integration` (macOS), Scheduled Task status (Windows), or `docker compose ps` — restart the service and confirm `GET /readyz` returns 200. |
