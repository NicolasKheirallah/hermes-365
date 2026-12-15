# Installation guide (macOS and Windows)

This guide covers installing, building, and running Hermes 365 on macOS 14+ or Windows 11. It does so alongside an existing Hermes Agent (`v0.23.1+`) setup. Hermes 365 does not modify Hermes core. It never reads Hermes profile secret stores for discovery (`auth.json`, `vault/`). It keeps the Hermes gateway strictly on loopback (`127.0.0.1:8642`).

## 0. Recommended: the one-command wizard

```bash
./scripts/setup.sh            # macOS / Linux / WSL2
.\scripts\setup.ps1           # Windows PowerShell
pnpm setup --dry-run          # preview only — changes nothing
```

The wizard (`scripts/setup.mjs`, Node stdlib only) runs before `pnpm install`. It walks through 8 stages. It auto-detects everything it can. It asks only what it cannot. Enter always accepts the detected default.

| # | Stage | What it automates |
|---|---|---|
| 1 | Tools & prerequisites | Checks Node/pnpm/Hermes/`az`/Tailscale versions; offers the exact `brew`/`winget`/`npm` install command for misses |
| 2 | Deployment mode | Full (Funnel + Azure + Teams), existing-config reuse, or local-only loopback — auto-detected default |
| 3 | Hermes gateway | Generates or reuses the `API_SERVER_KEY`, writes `API_SERVER_*` to `~/.hermes/.env`, syncs the key into **every** profile `.env` (backups in `~/.hermes/.hermes365-backups/`, mode 0600), offers `hermes gateway restart` |
| 4 | Public URL | Detects your `*.ts.net` domain from Tailscale, enables Funnel on port 3978 (opens the one-time tailnet approval link if needed) |
| 5 | Entra + Azure Bot | `az login` if needed, then find-or-create resource group, Entra app, service principal, Graph NAA patches, Bot F0 + Teams channel, mints the bot secret straight into `.env`, optional Graph permissions + admin consent |
| 6 | Configuration | Fills `.env` defaults (paths auto-detected) and validates with the service's own rules |
| 7 | Build & service | `pnpm install`/`build`, renders + installs the launchd/systemd/Scheduled Task service (with `--env-file`), builds the Teams zip |
| 8 | Verify | Live health checks (healthz, SPA, fail-closed 401, gateway, public URL) with a per-failure fix hint |

Re-running is safe and fast. Every stage detects existing state and verifies it instead of redoing. Existing state includes existing `.env` values, app, bot, Funnel, and synced profile keys. Flags: `--yes` (no prompts), `--dry-run`, `--mode full|existing|loopback`, `--only <stage>`, `--skip <stage>`, `--force`, `--uninstall [--purge-data]` (see §8).

**Graphical version:** after `pnpm install`, run `pnpm setup:ui`. It opens the same wizard in your browser. The UI is a flat, dark-first tool interface ([apps/setup-ui](../apps/setup-ui/server.mjs)). It provides live prerequisite/configuration detection, mode/scope/dry-run controls, a stage progress checklist, and the wizard's output streamed into the page. It binds `127.0.0.1` only. It requires the per-launch token printed in the URL. Detection responses never contain secret values. The CLI wizard remains the zero-dependency entry point. It can run before `pnpm install`. Walkthrough with screenshots: [setup-wizard.md](setup-wizard.md). Re-running after a tunnel domain change re-patches Entra + Bot. It rewrites `.env`. It repackages Teams. It restarts the service. No separate domain-update scripts are needed.

The only manual steps left are the ones Microsoft requires a human for. They are browser sign-ins (`az login`, Tailscale login/Funnel approval). They also include uploading the generated Teams zip in Teams. Everything below is the manual equivalent. It is kept as the reference for what the wizard does. It also serves as a fallback.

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

If your Hermes Agent runs inside WSL2 on Windows, install and run the Hermes 365 integration service in the same distro. Both then share `127.0.0.1` loopback and `~/.hermes`.

## 2. Clone, build, and test

```bash
git clone <your-repo-url> hermes-365
cd hermes-365
pnpm install
pnpm build
pnpm test
```

On macOS, you can also build and test the optional menu bar companion.

```bash
cd apps/macos
swift build
swift test
cd ../..
```

## 3. Enable Hermes local loopback API server

Hermes 365 talks to your local Hermes gateway over `127.0.0.1:8642` using a shared `API_SERVER_KEY`.

1. Generate a strong key with at least 16 characters. Use 32 random bytes, as recommended.
   - macOS / Linux / WSL2: `openssl rand -hex 32`.
   - Windows PowerShell: `[Convert]::ToHexString((1..32 | ForEach-Object { Get-Random -Maximum 256 }))`.

2. Add these lines to your Hermes `.env`. On macOS/WSL2, the file is `~/.hermes/.env`. On Windows, it is `%USERPROFILE%\.hermes\.env`.
   ```dotenv
   API_SERVER_ENABLED=true
   API_SERVER_HOST=127.0.0.1
   API_SERVER_PORT=8642
   API_SERVER_KEY=<your-generated-key>
   ```
   Keep `API_SERVER_HOST=127.0.0.1`. Never bind the raw Hermes gateway to `0.0.0.0`.

3. Hermes `v0.23.1` scopes `/p/{profile}/` credentials to each profile's own `.env`. Add the same `API_SERVER_KEY=<your-generated-key>` to each profile `.env` under `~/.hermes/profiles/<slug>/.env` or `%USERPROFILE%\.hermes\profiles\<slug>\.env`.

4. Restart Hermes. Verify the loopback connection.
   ```bash
   hermes gateway restart
   node scripts/verify-hermes-gateway.mjs
   ```

## 4. Configure `.env`

Copy `.env.example` to `.env` (already in `.gitignore`).

- On macOS / WSL2:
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

Tailscale Funnel gives your machine a stable `https://<machine>.<tailnet>.ts.net` URL with automatic TLS certificates and no port forwarding. Expose port `3978` only. Never expose `8642` or `3979`.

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
# Edit paths in the plist (replace __NODE_PATH__ with `command -v node`,
# /ABSOLUTE/PATH/TO/hermes365 with this repo path — this also covers the
# --env-file=<repo>/.env argument — and the log home path), then load:
# (Or just re-run `pnpm setup`: stage 7 renders and installs all of this.)
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.hermes365.integration.plist
launchctl kickstart -k gui/$(id -u)/com.hermes365.integration
```

Logs are appended by launchd without rotation. To bound growth, add a `newsyslog` rule. For example, use `/etc/newsyslog.d/hermes365.conf` with the two log paths. Use `644 10 10240 * Z` to compress and truncate. Rotate the files manually while the service is stopped instead.

Optional menu bar companion (macOS 14+).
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

> **Bind-mount ownership:** the container runs as uid 10001 by default. To let it write the mounted `~/.hermes365` database/token files as your host user, start compose with `HOST_UID=$(id -u) HOST_GID=$(id -g) docker compose up -d`. The compose file maps `user:` accordingly. Alternatively, `chown` the mounted directories to uid 10001.
>
> **Limitation:** the container image contains the integration service only. There is no `hermes` CLI inside it. Features that shell out to `hermes` (Kanban/project bridge, model switching, pause/resume, worktree listing) need one of two setups. They require either the host CLI reachable from the container or a Hermes gateway deployment on the same Docker network. Set `HERMES_GATEWAY_URL` accordingly. The compose file defaults to `host.docker.internal:8642`. Teams/Graph/approval flows that use the HTTP gateway work in gateway-only mode.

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

Use the wizard. It unloads/removes the background service for your OS. It turns Funnel off. By default, it **keeps** your data.

```bash
pnpm setup --uninstall --dry-run   # preview the plan
pnpm setup --uninstall             # execute (service + tunnel removed, data kept)
pnpm setup --uninstall --purge-data  # also delete ~/.hermes365 (database/backups)
```

Manual equivalent:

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

Neither path modifies your `~/.hermes` directory.
