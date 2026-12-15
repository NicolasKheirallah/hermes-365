param(
  [string]$RepoPath = (Get-Location).Path,
  [string]$TaskName = "Hermes365Integration"
)

$ErrorActionPreference = "Stop"
$NodeExe = (Get-Command node).Source
$EntryScript = Join-Path $RepoPath "services\integration\dist\index.js"

if (-not (Test-Path $EntryScript)) {
  Write-Error "Build output not found at $EntryScript. Run 'pnpm build' first."
  exit 1
}

$RunnerCmd = "Get-Content '$RepoPath\.env' | ForEach-Object { if (`$_ -match '^([A-Za-z0-9_]+)=(.*)$') { [Environment]::SetEnvironmentVariable(`$matches[1], `$matches[2].Trim([char]34), 'Process') } }; & '$NodeExe' '$EntryScript'"
$Action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -Command `"$RunnerCmd`"" -WorkingDirectory $RepoPath
$Trigger = New-ScheduledTaskTrigger -AtLogOn
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Seconds 0)

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName
Write-Host "Registered and started Windows Scheduled Task '$TaskName'."
