# Setup wizard guide (CLI + graphical UI)

Hermes 365 deploys with one interactive wizard, in a terminal or browser. Both drive the same engine ([`scripts/setup.mjs`](../scripts/setup.mjs)). Behavior, safety checks, and output are identical. Pick whichever you prefer.

- **CLI:** `./scripts/setup.sh` (macOS/Linux/WSL2), `.\scripts\setup.ps1` (Windows), or `pnpm setup`. Dependency-free Node runs even before `pnpm install`.
- **Graphical UI:** run `pnpm setup:ui` after `pnpm install`. It is a flat, dark-first tool interface in the browser. It has solid hairline panels, system fonts, stepper progress, and a live console. A light theme is included. A loopback-only local server serves it ([`apps/setup-ui/server.mjs`](../apps/setup-ui/server.mjs)). It streams the wizard's live output into the page. The main app stays Fluent UI v9 per DESIGN.md. The installer intentionally uses its own quieter design system.

> **About the screenshots:** every image in this guide was captured against *fixture* data: a demo machine with a fake Tailscale domain (`demo-mac.tail1234.ts.net`), sequential example GUIDs (`11111111-…`, `33333333-…`), and temporary home directories. No live tenant, tunnel, or machine is shown. Nothing was changed on the capture machine (dry-runs were used where applicable).

## Screenshots

### Graphical UI: detected state

The UI detects everything up front. It detects tool versions and your already-configured values. It detects the deployment mode, the Hermes profile count, and whether the service is running. Secrets appear only as presence badges, never values.

![Setup UI initial page: Prerequisites all found, Detected configuration showing example domain demo-mac.tail1234.ts.net, 3 Hermes profiles, masked Entra configuration, Deploy options, Progress checklist, and empty Live output panel](assets/setup/setup-ui.png)

### Graphical UI: dry run completed

With **Dry run** on, the wizard streams its plan into the page. It ticks off all 8 stages without changing anything. Turn the toggle off and press **Run setup** to execute for real.

![Setup UI after a dry run: all 8 stages marked Done, green Finished successfully banner explaining it was a preview, and streamed wizard output ending with local and public app URLs](assets/setup/setup-ui-dryrun.png)

### CLI: dry-run plan

`pnpm setup --dry-run` prints the same detection live. It shows tools, mode, profile sync status, and the detected domain. It shows the Azure account with the tenant masked. It shows configuration writes it *would* make. It shows the service install plan. It shows the verification checks it *will* run.

![Terminal render of pnpm setup --dry-run with example fixture data: 8 stages, detected example domain, masked tenant, placeholder warnings, and handoff URLs](assets/setup/wizard-dryrun.png)

### CLI: fresh-machine loopback run

`--yes --mode loopback` on an empty home shows the automation working unattended. It generates a masked key. It writes `.env`. It syncs each profile. It uses loopback placeholders. No prompts appear.

![Terminal render of a fresh loopback wizard run: generated masked API key, configuration writes, Hermes profiles updated, loopback mode confirmation](assets/setup/wizard-loopback.png)

## Quick start

### CLI

```bash
git clone https://github.com/NicolasKheirallah/hermes-365.git
cd hermes-365
./scripts/setup.sh            # Windows: .\scripts\setup.ps1
```

Preview first (changes nothing): `pnpm setup --dry-run`. Unattended: `pnpm setup --yes`.

### Graphical UI

```bash
pnpm install
pnpm setup:ui                 # prints a http://127.0.0.1:3980/?token=… URL and opens it
```

The token in the URL is required for every API call. It is per-launch. The server binds `127.0.0.1` only. It is never reachable from the network. Close it with Ctrl-C in the terminal that launched it.

Either way, you finish with the same two unavoidable manual moments. Microsoft requires a human in a browser. The moments are signing in (`az login`, Tailscale/Funnel approval if prompted) and uploading `apps/teams/hermes365-teams-app.zip` in Teams. The wizard ends by walking you through both.

## What the wizard does (8 stages)

| # | Stage | Automation |
|---|---|---|
| 1 | Tools & prerequisites | Checks Node ≥ 22.13, pnpm ≥ 10, Hermes ≥ 0.23.1, `az`, Tailscale, Git; offers the exact `brew`/`winget`/`npm` install for anything missing |
| 2 | Deployment mode | Full / reuse-existing / loopback — auto-detected default, Enter accepts |
| 3 | Hermes gateway | Generates or reuses the `API_SERVER_KEY`, writes `API_SERVER_*` to `~/.hermes/.env`, syncs the key into **every** profile `.env` (backups in `~/.hermes/.hermes365-backups/`, mode 0600), offers `hermes gateway restart` |
| 4 | Public URL | Detects your `*.ts.net` domain from Tailscale, enables Funnel on port 3978 (opens the one-time tailnet approval link if needed); loopback mode records `TUNNEL_PROVIDER=none` instead |
| 5 | Entra + Azure Bot | `az login` if needed, then find-or-create resource group, Entra app, service principal, both Graph NAA patches, Bot F0 + Teams channel, mints the bot secret directly into `.env`, optional Graph permissions + admin consent |
| 6 | Configuration | Fills `.env` defaults (paths auto-detected) and validates with the service's own fail-closed rules |
| 7 | Build & service | `pnpm install`/`build`, renders + installs the launchd/systemd/Scheduled Task service (with `--env-file`), builds the Teams zip |
| 8 | Verify | Live checks — healthz, SPA, fail-closed 401, gateway reachability, public URL — each failure with a concrete fix |

In the UI, stages appear as the **Progress** checklist. The **Live output** panel streams the identical CLI text. **Run scope → Verification only** runs just stage 8 against your running service.

## Deployment modes

| Mode | Flag / UI choice | Tunnel | Azure | Teams package | Use when |
|---|---|---|---|---|---|
| Full setup | `--mode full` (default on a fresh `.env`) | Tailscale Funnel (or your existing Cloudflare/devtunnel choice) | Provisions Entra app + Bot F0 | Built | First deploy |
| Reuse existing | `--mode existing` (auto-detected when real app ids are already in `.env`) | Detected domain re-applied | Reuses ids; refreshes patches, bot endpoint, packages | Rebuilt | Repairs, domain changes, upgrades |
| Local only | `--mode loopback` | None (`TUNNEL_PROVIDER=none`) | Skipped; placeholder ids written | Skipped | Trying the web UI locally without Teams |

## CLI flags

| Flag | Meaning |
|---|---|
| `--yes` | Never prompt; use auto-detected values (browser sign-ins may still open) |
| `--dry-run` | Detection + plan only; mutates nothing on disk or in Azure |
| `--mode full\|existing\|loopback` | Deployment mode (default: auto-detect) |
| `--only <stage>` / `--skip <stage>` | Run/skip stages by name (`tools,mode,hermes,tunnel,azure,config,build,verify`) or number 1–8 |
| `--force` | Rebuild/reinstall even when detection says already done |
| `--public-domain <host>` | Public hostname to use instead of the detected one |
| `--tunnel-provider <p>` | `tailscale` \| `cloudflare` \| `devtunnel` (skips the prompt) |
| `--region <azure-region>` | Region used if the resource group must be created (default `westeurope`) |
| `--uninstall [--purge-data]` | Remove the background service + tunnel; data kept unless `--purge-data` |
| `--env-path <path>`, `--home <path>` | Override `.env` / home detection (tooling and tests) |

In the UI, these map to mode radios and **Run scope** radios. **Dry run** and **Force** are switches. The **Uninstall** card includes its own purge switch and confirmation dialog. The UI also provides **Stop**. The Deploy card also carries three parity fields. They are **Public domain** override, **Tunnel provider**, and **Azure region**. It also has an **advanced** accordion to run individual stages. It has copy buttons for the detected domain and the streamed output. On a TTY the CLI colours its output (stage headers, ✓/⚠/✗) unless `NO_COLOR` is set or `TERM=dumb`. Piped output stays plain text.

## Safety model

**Loopback only.** The UI server binds `127.0.0.1`. It needs its per-launch token. Its detection endpoint returns presence flags and masked ids. It never returns secret values. The wizard never prints a secret in full. Keys show as `••••` plus the last 4.

**Preview before change.** `--dry-run` in the CLI, or the UI Dry run toggle, performs every read-only detection. It prints every intended write and command, with zero mutation.

**Backups before edits.** Every Hermes `.env` the wizard changes is first copied (mode 0600) to `~/.hermes/.hermes365-backups/<timestamp>/`.

**Confirm gates.** Tool installs, Azure resource creation, gateway restart, and data purge ask first (the UI uses a confirmation dialog for uninstall). `--yes` counts as pre-approval.

**Fail-closed validation.** Stage 6 mirrors the service's config rules. Placeholder GUIDs and keys block a real run with per-key fix hints. The wizard downgrades them to warnings in loopback mode. Placeholders are intentional there.

**Idempotent.** Re-running detects existing state (app, bot, Funnel, synced keys, installed service) and verifies instead of duplicating. A failed stage names the fix. Re-running resumes where it stopped.

**Hermes stays untouched** except the documented `API_SERVER_*` lines in profile/main `.env` files. Profile discovery never reads `auth.json` or `vault/`.

## Uninstall

```bash
pnpm setup --uninstall --dry-run   # preview the plan
pnpm setup --uninstall             # remove service + tunnel, keep ~/.hermes365 data
pnpm setup --uninstall --purge-data  # also delete ~/.hermes365 (database & backups — confirm-gated)
```

Or use the UI's **Uninstall** card. Manual equivalents and log locations: [INSTALLATION.md §8](INSTALLATION.md#8-uninstall).

## Troubleshooting

| Symptom | Fix |
|---|---|
| “A public domain is required…” | Tailscale isn't signed in or detected — run `tailscale up`, or pass the domain when prompted; `--mode loopback` skips this entirely |
| `az login` didn't complete | Finish the browser sign-in it opened, then re-run — completed stages are skipped |
| Hermes gateway unreachable at verify | Confirm `API_SERVER_ENABLED=true`, host `127.0.0.1`, port `8642`, and the **same** `API_SERVER_KEY` in `~/.hermes/.env` and every profile `.env` (the wizard syncs these), then `hermes gateway restart` and `pnpm setup --only verify` |
| `403` from Teams/Graph after setup | Your Object ID must be in `ALLOWED_USER_OIDS`; the wizard adds the `az`-signed-in user automatically — add others in `.env` and restart the service |
| UI page says “Access token required” | Open the exact URL printed by `pnpm setup:ui` (it carries the token); bookmarks from a previous launch are stale by design |
| UI shows a required tool Missing | Install it (the card names the version needed; the CLI wizard offers the exact command), then **Re-check** |
| Run failed midway | Read the failing stage in the output, fix that one thing, re-run — finished stages verify and skip |

## Deeper references

- [INSTALLATION.md](INSTALLATION.md): manual step-by-step equivalent, service management, logs.
- [SETUP.md](SETUP.md): what the Azure stage provisions (Entra app, NAA patches, Bot F0, Graph permissions) and the manual fallback.
- [SECURITY.md](../SECURITY.md): threat model for the tunnel-exposed service
