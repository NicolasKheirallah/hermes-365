# Installation guide (macOS and Windows)

This guide covers installing, building, and running Hermes 365 on macOS 14+ or Windows 11 alongside an existing Hermes Agent (`v0.23.1+`) setup. Hermes 365 does not modify Hermes core, never reads Hermes secret files (`.env`, `auth.json`, `vault/`), and keeps the Hermes gateway strictly on loopback (`127.0.0.1:8642`).

## 1. Prerequisites

| Component | Minimum version | Check command |
|---|---|---|
| OS | macOS 14+ or Windows 11 | `sw_vers` or `winver` |
| Free disk space | 2 GB recommended | `df -h /` or `Get-PSDrive C` |
| Hermes Agent | `v0.23.1+` | `hermes --version` |
| Node.js | `22.13.0+` | `node -v` |
| pnpm | `10+` | `pnpm -v` |
| Tailscale | Latest | `tailscale version` |
| Azure CLI | Latest | `az version` |
| Swift (macOS companion only) | `6.0+` | `swift --version` |

### Installing tools on macOS

```bash
brew install node azure-cli
npm install -g pnpm
xcode-select --install
brew install --cask tailscale
```

### Installing tools on Windows (winget / PowerShell)

```powershell
winget install OpenJS.NodeJS.LTS
winget install Microsoft.AzureCLI
winget install Tailscale.Tailscale
npm install -g pnpm
```

If your Hermes Agent runs inside WSL2 on Windows, install and run the Hermes 365 integration service inside the same WSL2 distro so both share `127.0.0.1` loopback and `~/.hermes`.

## 2. Clone, build, and test

```bash
git clone <your-repo-url> hermes-365
cd hermes-365
pnpm install
pnpm build
pnpm test
```

On macOS, you can also build and test the optional menu bar companion:

```bash
cd apps/macos
swift build
swift test
cd ../..
```

## 3. Enable Hermes local loopback API server

Hermes 365 talks to your local Hermes gateway over `127.0.0.1:8642` using a shared `API_SERVER_KEY`.

1. Generate a strong key (at least 16 characters, 32 random bytes recommended):
   - macOS / Linux / WSL2: `openssl rand -hex 32`
   - Windows PowerShell: `[Convert]::ToHexString((1..32 | ForEach-Object { Get-Random -Maximum 256 }))`

2. Add these lines to your Hermes `.env` (`~/.hermes/.env` on macOS/WSL2, or `%USERPROFILE%\.hermes\.env` on Windows):
   ```dotenv
   API_SERVER_ENABLED=true
   API_SERVER_HOST=127.0.0.1
   API_SERVER_PORT=8642
   API_SERVER_KEY=<your-generated-key>
   ```
   Keep `API_SERVER_HOST=127.0.0.1`. Never bind the raw Hermes gateway to `0.0.0.0`.

3. Because Hermes `v0.23.1` scopes `/p/{profile}/` credentials to each profile's own `.env`, add the same `API_SERVER_KEY=<your-generated-key>` to each profile `.env` under `~/.hermes/profiles/<slug>/.env` (or `%USERPROFILE%\.hermes\profiles\<slug>\.env`).

4. Restart Hermes and verify the loopback connection:
   ```bash
   hermes gateway restart
   node scripts/verify-hermes-gateway.mjs
   ```

## 4. Configure `.env`

Copy `.env.example` to `.env` (already in `.gitignore`):

- macOS / WSL2:
  ```bash
  cp .env.example .env
  chmod 600 .env
  ```
- Windows PowerShell:
  ```powershell
  Copy-Item .env.example .env
  ```

Set `HERMES_HOME`, `HERMES_API_SERVER_KEY` (matching Step 3), `HERMES365_DB_PATH`, and your Entra ID / Azure Bot values from [docs/SETUP.md](SETUP.md).

## 5. Enable Tailscale Funnel on port 3978

Tailscale Funnel gives your machine a stable `https://<machine>.<tailnet>.ts.net` URL with automatic TLS certificates and no port forwarding. Expose port `3978` only; never expose `8642` or `3979`.

- macOS / WSL2:
  ```bash
  chmod +x infrastructure/tailscale/setup-funnel.sh
  ./infrastructure/tailscale/setup-funnel.sh
  ```
- Windows PowerShell:
  ```powershell
  .\infrastructure\tailscale\setup-funnel.ps1
  ```

If Funnel is not yet enabled on your tailnet, Tailscale prints a one-click approval link. Open it, enable Funnel, and confirm with `tailscale funnel status`.

For Cloudflare Named Tunnels instead of Tailscale, see `infrastructure/cloudflare/config.example.yml` and set `TUNNEL_PROVIDER=cloudflare`.

## 6. Run as a background service

### macOS (`launchd`)

```bash
mkdir -p ~/.hermes365/logs
cp infrastructure/launchd/com.hermes365.integration.plist.template \
   ~/Library/LaunchAgents/com.hermes365.integration.plist
# Edit paths in the plist, then load:
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.hermes365.integration.plist
launchctl kickstart -k gui/$(id -u)/com.hermes365.integration
```

Optional menu bar companion (macOS 14+):
```bash
cd apps/macos
swift build -c release
.build/release/Hermes365Companion &
```

### Windows (Scheduled Task)

```powershell
.\infrastructure\windows\install-service.ps1
```

This registers and starts a hidden logon task (`Hermes365Integration`) that loads `.env`, runs `services\integration\dist\index.js`, and restarts automatically on failure.

### Optional Docker deployment

```bash
docker compose -f infrastructure/docker/docker-compose.yml up -d
```

## 7. Verify your installation

```bash
# Public liveness probe -> {"status":"ok"}
curl -sS https://<your-machine>.<your-tailnet>.ts.net/healthz

# Fail-closed auth check -> must return HTTP 401
curl -sS -o /dev/null -w "HTTP %{http_code}\n" https://<your-machine>.<your-tailnet>.ts.net/api/v1/agents

# Teams Tab SPA -> must return HTTP 200
curl -sS -o /dev/null -w "HTTP %{http_code}\n" https://<your-machine>.<your-tailnet>.ts.net/app/

# Loopback diagnostics -> status: "healthy", gatewayReachable: true
curl -sS http://127.0.0.1:3979/local/diagnostics
```

## 8. Uninstall

- **macOS:**
  ```bash
  launchctl bootout gui/$(id -u)/com.hermes365.integration 2>/dev/null || true
  rm -f ~/Library/LaunchAgents/com.hermes365.integration.plist
  tailscale funnel --https=443 off
  rm -rf ~/.hermes365
  ```
- **Windows PowerShell:**
  ```powershell
  Unregister-ScheduledTask -TaskName "Hermes365Integration" -Confirm:$false
  tailscale funnel --https=443 off
  Remove-Item -Recurse -Force "$env:USERPROFILE\.hermes365"
  ```

Neither command modifies your `~/.hermes` directory.
