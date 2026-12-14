#!/usr/bin/env bash
set -euo pipefail

# Hermes 365 — Primary Zero-Cost Stable HTTPS Ingress via Tailscale Funnel
# Exposes ONLY the Hermes 365 Integration Service port (default 3978).
# NEVER exposes the local Hermes gateway (8642) or local diagnostics port (3979).

PORT="${HERMES365_PORT:-3978}"

if ! command -v tailscale >/dev/null 2>&1; then
  echo "Error: 'tailscale' CLI not found on PATH."
  echo "Install Tailscale for macOS (https://tailscale.com/download/mac) and ensure the CLI is enabled."
  exit 1
fi

echo "Configuring Tailscale Funnel for http://127.0.0.1:${PORT} ..."
tailscale funnel --bg "${PORT}"

echo ""
echo "Active Tailscale Funnel status:"
tailscale funnel status
echo ""
echo "Reminder: Tailscale Funnel provides TLS transport only."
echo "Authentication and authorization are enforced by Hermes 365 (Bot JWT + Entra JWT + Owner Allowlist)."
