# Microsoft 365 and Teams setup guide

This guide walks through configuring Microsoft Entra ID, Azure Bot Service (F0 Free), least-privilege Microsoft Graph permissions, and the Teams app package. All steps work from macOS, Linux, or Windows PowerShell using the Azure CLI (`az`).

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

In Windows PowerShell:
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

Microsoft Graph rejects referencing a new scope ID inside `preAuthorizedApplications` in the same PATCH request, so run these as two calls.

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

In Microsoft Entra admin center, open App registrations, Hermes 365, API permissions, Add a permission, Microsoft Graph (Delegated), and add only the workloads you use:

| Workload | Permission | Guardrail |
|---|---|---|
| Core identity | `User.Read` | Identifies the signed-in owner |
| SharePoint Online | `Sites.Selected` | Scoped to bound project sites; retrieved text is framed as untrusted data |
| Microsoft Planner | `Tasks.ReadWrite` | One-way push from Hermes Kanban to Planner |
| Outlook Calendar | `Calendars.Read` | Read-only context for briefings |
| Outlook Mail | `Mail.ReadWrite` | Draft-only (`POST /me/messages`); never calls `/sendMail` |

Click Grant admin consent for your tenant.

## 4. Package and upload the Teams app

Build `apps/teams/hermes365-teams-app.zip` (works on macOS, Linux, and Windows):

```bash
TEAMS_APP_ID="$APP_ID" BOT_APP_ID="$APP_ID" ENTRA_CLIENT_ID="$APP_ID" \
  PUBLIC_DOMAIN="$DOMAIN" pnpm package:teams
```

Upload `apps/teams/hermes365-teams-app.zip` in either:
- **Teams Admin Center:** Teams apps, Manage apps, Actions, Upload new app.
- **Teams Client (sideloading):** Apps, Manage your apps, Upload an app, Upload a custom app.

To bind a project channel, open any Teams channel, click `+` (Add a tab), pick Hermes 365, select the project in `/app/channel-config`, and click Save.

## 5. Updating your public domain later

- macOS / Linux / WSL2: `./scripts/update-public-domain.sh <new-domain.ts.net>`
- Windows PowerShell: `.\scripts\update-public-domain.ps1 -NewDomain <new-domain.ts.net>`

## 6. Backup and recovery

Trigger a hot SQLite backup anytime via `POST /api/v1/system/backup` or `sqlite3 ~/.hermes365/hermes365.db ".backup ~/hermes365-backup.db"`. To halt all autonomous Hermes cron and Kanban dispatch immediately, click Pause All in the workspace top bar or run `hermes pause`.

## 7. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `Schema validation failed at 'nestedAppAuthInfo'` | Teams Admin Center enforces GA `v1.19` schema | Keep `manifestVersion: "1.19"` and `webApplicationInfo` in `apps/teams/manifest.template.json`. |
| `Update your manifest to include supportsChannelFeatures=tier1` | Required for channel-capable Teams apps | Keep `"supportsChannelFeatures": "tier1"` in `manifest.template.json`. |
| Unstyled HTML or black text in Teams tab | CSP blocking Fluent UI v9 Griffel `<style>` tags | Ensure `style-src 'self' 'unsafe-inline'` is set in `services/integration/src/app.ts`. |
| `HTTP 401` on `/p/<profile>/v1/runs` | Profile `.env` missing matching `API_SERVER_KEY` | Add the same `API_SERVER_KEY` to `~/.hermes/profiles/<slug>/.env`. |
| `hermes.gatewayReachable: false` | Local Hermes `api_server` disabled | Set `API_SERVER_ENABLED=true`, `API_SERVER_HOST=127.0.0.1`, `API_SERVER_PORT=8642` in `~/.hermes/.env` and run `hermes gateway restart`. |
| `403 Forbidden` on `/api/v1/*` or `/api/messages` | Caller tenant or user OID not in allowlist | Add your Entra Object ID to `ALLOWED_USER_OIDS` in `.env` and restart. |
