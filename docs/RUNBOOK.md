# Operations Runbook — Hermes 365

Single page for the failure drills. Service facts: single-host, local-first;
SQLite at `HERMES365_DB_PATH` (default `~/.hermes365/hermes365.db`), backups
beside it in `backups/`; logs are structured JSON on stderr/stdout
(`HERMES365_LOG_LEVEL`); health at `GET /healthz` (liveness),
`GET /readyz` (readiness, boolean only), `GET /api/v1/health` (detailed,
authenticated).

## Hermes gateway down

Symptoms: `/api/v1/health` reports `status: offline`, agents list empty,
runs fail to start.
1. Check the local Hermes gateway: `hermes` CLI responds? Gateway port
   (`HERMES_GATEWAY_URL`, default `http://127.0.0.1:8642`) reachable?
2. Verify `HERMES_API_SERVER_KEY` matches the gateway key (≥16 chars;
   rotation procedure in `docs/SETUP.md`).
3. The service reconciles tracked runs every 60s once Hermes returns;
   no restart needed. Pending approvals stay decidable.

## Tunnel down (Teams can't reach you)

Symptoms: bot stops responding in Teams; tab content fails to load;
`/readyz` 503 while `/healthz` stays 200.
1. Check the tunnel provider (`TUNNEL_PROVIDER`): Tailscale Funnel /
   Cloudflare / devtunnel status on the host.
2. Confirm `HERMES365_PUBLIC_BASE_URL` still matches the live public host
   (config requires `https://` whenever a tunnel is enabled).
3. Non-browser clients (bot delivery) pause without a live browser token for
   Graph; web tabs recover automatically on reconnect.

## DB corrupt / restore drill

1. Stop the service (SIGTERM drains SSE and exits 0).
2. Backups live in `<db-dir>/backups/` (newest 14 kept; daily scheduled +
   manual). Verify a candidate with `sqlite3 <file> "PRAGMA integrity_check;"`.
3. Restore is staged: place the verified copy beside the live DB name the
   service expects, then start — the staged restore is integrity-applied
   before the store opens (`services/integration/src/index.ts`).
4. `/system/metrics` alerts (`dbIntegrity`, backup freshness) confirm health
   after restart. Drill this quarterly; restore requires a restart by design.

## Bot secret rotation

1. Rotate `BOT_APP_PASSWORD` in Azure Bot registration.
2. Update `.env` (`BOT_APP_PASSWORD`, 0600), restart the service.
3. Send the bot a test message; proactive sends resume (fallback sender is
   used while unconfigured — check logs for `verifyBotRequest` failures).

## Revoked Entra consent / token failures

Symptoms: 401/403 on every API call; "Connect Microsoft 365" loops.
1. Re-consent via the web sign-in flow; confirm `ENTRA_CLIENT_ID` /
   `ENTRA_TENANT_ID` match the app registration (config fails startup on
   non-GUID or all-zeros placeholder values behind a tunnel).
2. `ALLOWED_TENANT_ID` must equal `ENTRA_TENANT_ID` and
   `ALLOWED_USER_OIDS` must contain your OID (fail-closed by design).
3. Graph 403s: check server log `graph.token_binding_failed` reason category
   (`signature` = forged/expired token, `oid_mismatch`, `audience`, `scope`).

## Logs per OS

- **macOS:** launchd service logs (see `docs/INSTALLATION.md` § service);
  rotate with `newsyslog` config shipped in `infrastructure/`.
- **Windows:** Scheduled Task output / tray app log (see
  `infrastructure/windows/`).
- Structured JSON lines carry `correlationId`; quote it when reporting issues.

## Known production constraints (documented, not defects)

- Single-host SQLite: no clustering/failover; restart-to-restore.
- Process-global SSE bus (approval events scoped to owners).
- English-only UI; background Graph work requires a live browser token
  (no on-behalf-of flow).
