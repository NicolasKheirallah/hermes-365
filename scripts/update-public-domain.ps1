param(
  [Parameter(Mandatory = $true)]
  [string]$NewDomain
)

$ErrorActionPreference = "Stop"

if (Test-Path ".env") {
  Get-Content ".env" | ForEach-Object {
    if ($_ -match "^([A-Z0-9_]+)=(.*)$") {
      [Environment]::SetEnvironmentVariable($matches[1], $matches[2], "Process")
    }
  }
}

$AppId = $env:ENTRA_CLIENT_ID
$Rg = if ($env:AZURE_RESOURCE_GROUP) { $env:AZURE_RESOURCE_GROUP } else { "rg-hermes365" }
$BotName = $env:AZURE_BOT_NAME
if (-not $AppId -or -not $BotName) {
  Write-Error "ENTRA_CLIENT_ID and AZURE_BOT_NAME must be set in .env or environment."
  exit 1
}

$ObjId = if ($env:ENTRA_APP_OBJECT_ID) {
  $env:ENTRA_APP_OBJECT_ID
} else {
  az ad app show --id $AppId --query id -o tsv
}

Write-Host "1. Updating Azure Bot ($BotName) messaging endpoint to https://$NewDomain/api/messages ..."
az bot update --resource-group $Rg --name $BotName --endpoint "https://$NewDomain/api/messages" --query "{name:name,endpoint:properties.endpoint}" -o json

Write-Host "2. Updating Entra ID identifierUris and NAA redirectUris..."
$patchBody = @{
  identifierUris = @("api://$NewDomain/$AppId")
  spa = @{
    redirectUris = @(
      "https://$NewDomain/app/",
      "http://localhost:5173/app/",
      "http://127.0.0.1:3978/app/",
      "http://localhost:3978/app/",
      "brk-multihub://$NewDomain"
    )
  }
} | ConvertTo-Json -Depth 5 -Compress

az rest --method PATCH --uri "https://graph.microsoft.com/v1.0/applications/$ObjId" --headers "Content-Type=application/json" --body $patchBody

Write-Host "3. Updating local .env..."
if (Test-Path ".env") {
  $content = Get-Content ".env" -Raw
  $content = $content -replace "(?m)^HERMES365_PUBLIC_BASE_URL=.*$", "HERMES365_PUBLIC_BASE_URL=https://$NewDomain"
  Set-Content ".env" $content -NoNewline
}

Write-Host "4. Rebuilding apps/teams/hermes365-teams-app.zip..."
$env:TEAMS_APP_ID = $AppId
$env:BOT_APP_ID = $AppId
$env:ENTRA_CLIENT_ID = $AppId
$env:PUBLIC_DOMAIN = $NewDomain
pnpm package:teams

Write-Host ""
Write-Host "Done. Upload apps/teams/hermes365-teams-app.zip in Microsoft Teams -> Apps -> Manage your apps -> Upload a custom app."
