#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: ./scripts/update-public-domain.sh <your-mac.your-tailnet.ts.net>"
  exit 1
fi

NEW_DOMAIN="$1"

if [ -f .env ]; then
  set -a && source .env && set +a
fi

APP_ID="${ENTRA_CLIENT_ID:?ENTRA_CLIENT_ID must be set in .env or environment}"
RG="${AZURE_RESOURCE_GROUP:-rg-hermes365}"
BOT_NAME="${AZURE_BOT_NAME:?AZURE_BOT_NAME must be set in .env or environment}"
OBJ_ID="${ENTRA_APP_OBJECT_ID:-$(az ad app show --id "${APP_ID}" --query id -o tsv)}"

echo "1. Updating Azure Bot (${BOT_NAME}) messaging endpoint to https://${NEW_DOMAIN}/api/messages ..."
az bot update \
  --resource-group "${RG}" \
  --name "${BOT_NAME}" \
  --endpoint "https://${NEW_DOMAIN}/api/messages" \
  --query "{name:name,endpoint:properties.endpoint}" -o json

echo "2. Updating Entra ID identifierUris & NAA redirectUris..."
az rest --method PATCH \
  --uri "https://graph.microsoft.com/v1.0/applications/${OBJ_ID}" \
  --headers "Content-Type=application/json" \
  --body "{
    \"identifierUris\": [\"api://${NEW_DOMAIN}/${APP_ID}\"],
    \"spa\": {
      \"redirectUris\": [
        \"https://${NEW_DOMAIN}/app/\",
        \"http://localhost:5173/app/\",
        \"http://127.0.0.1:3978/app/\",
        \"http://localhost:3978/app/\",
        \"brk-multihub://${NEW_DOMAIN}\"
      ]
    }
  }"

echo "3. Updating local .env..."
if [ -f .env ]; then
  sed -i '' "s|^HERMES365_PUBLIC_BASE_URL=.*|HERMES365_PUBLIC_BASE_URL=https://${NEW_DOMAIN}|" .env
fi

echo "4. Rebuilding apps/teams/hermes365-teams-app.zip..."
TEAMS_APP_ID="${APP_ID}" BOT_APP_ID="${APP_ID}" ENTRA_CLIENT_ID="${APP_ID}" PUBLIC_DOMAIN="${NEW_DOMAIN}" pnpm package:teams

echo ""
echo "Done! Upload apps/teams/hermes365-teams-app.zip in Microsoft Teams -> Apps -> Manage your apps -> Upload a custom app."
