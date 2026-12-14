$ErrorActionPreference = "Stop"

# Hermes 365 - Tailscale Funnel setup for Windows
# Exposes only port 3978. Never expose port 8642 (Hermes gateway) or 3979 (local diagnostics).

$Port = if ($env:HERMES365_PORT) { $env:HERMES365_PORT } else { "3978" }

if (-not (Get-Command tailscale -ErrorAction SilentlyContinue)) {
  Write-Error "tailscale CLI not found on PATH. Install Tailscale for Windows from https://tailscale.com/download/windows."
  exit 1
}

Write-Host "Configuring Tailscale Funnel for http://127.0.0.1:$Port ..."
tailscale funnel --bg $Port

Write-Host ""
Write-Host "Active Tailscale Funnel status:"
tailscale funnel status
Write-Host ""
Write-Host "Tailscale Funnel provides TLS transport only. Hermes 365 enforces Bot JWT, Entra JWT, and owner allowlist checks."
