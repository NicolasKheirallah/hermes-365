# Hermes 365 setup wizard launcher (Windows / PowerShell).
# Finds Node >= 22.13, then runs the dependency-free wizard so it works
# even before `pnpm install` has ever run.
$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js not found on PATH. Install it with: winget install OpenJS.NodeJS.LTS"
  exit 1
}

$nodeMajor = [int](node -p "process.version.replace(/^v/, '').split('.')[0]")
$nodeMinor = [int](node -p "process.version.replace(/^v/, '').split('.')[1]")
if (-not ($nodeMajor -gt 22 -or ($nodeMajor -eq 22 -and $nodeMinor -ge 13))) {
  Write-Error "Node $(node -v) is too old - Hermes 365 needs Node >= 22.13. Upgrade Node, then re-run."
  exit 1
}

& node (Join-Path $RootDir "scripts\setup.mjs") @args
exit $LASTEXITCODE
