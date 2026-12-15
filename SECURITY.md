# Hermes 365: Security Architecture & Threat Model

**Classification:** Privileged Local-First Agent Control Plane.  
**Default Posture:** Secure-by-Default, Single-Tenant, Single-Owner Allowlist, Fail-Closed.

---

## 1. Security invariants (non-negotiable)

1. **Zero Public Exposure of Hermes Core:** The local Hermes gateway (`api_server.py`) remains bound strictly to loopback (`127.0.0.1`). It uses a strong `API_SERVER_KEY`. The key is stored in macOS Keychain. Tailscale Funnel / tunnels terminate exclusively at the Hermes 365 Integration Service.
2. **Never Read or Transmit Hermes Secrets:** Hermes 365's profile scanner strictly ignores `.env`, `auth.json`, `vault/`, and token caches inside `~/.hermes/`. Internal chain-of-thought, raw environment variables, and credentials are never sent to Microsoft Teams. **Sole provisioning exception:** the interactive setup wizard (`scripts/setup.mjs`) reads/writes `API_SERVER_KEY` lines in `~/.hermes/.env` and profile `.env` files during initial provisioning (0600 backups, masked prompts); discovery/scanners never do. The companion Keychain UI stores the Hermes 365 service's own `BOT_APP_PASSWORD`/`HERMES_API_SERVER_KEY` env values for operator convenience — the integration service itself consumes env/`.env` only (Keychain-sourced by operator tooling, never read by the service at startup).
3. **Fail-Closed Authentication & Authorization:** Principals carry `owner` / `collaborator` / `viewer` roles. Viewer is read-only. Viewer read scope explicitly includes session transcripts/search, detailed health, and cron/job reads (all read-only surfaces); memory/artifact writes and every mutation remain collaborator+/owner. This tiering is intentional for the single trusted-team v1 model (audit SEC-10) — revisit if multi-team tenancy arrives. Approvals, publishing, and system controls are owner-only. Env-allowlisted OIDs without a principal row resolve to owner (single-owner default, warned at startup). To demote an env user, remove them from `ALLOWED_USER_OIDS` and add a principal row with the lesser role.
   - Every `/api/messages` request must pass Bot Framework JWT signature, issuer, audience, and timestamp validation. It must also pass Tenant ID (`tid`) and Owner Object ID (`oid`) allowlist checks.
   - Every `/api/v1/*` request must pass Entra ID JWT signature validation (against Entra JWKS), audience check, and Tenant/Owner allowlist checks.
   - A tunnel (Tailscale Funnel / Cloudflare) is never treated as an authentication or authorization boundary.
4. **Backend-Verified Approvals:** Every Adaptive Card action (`approve`, `deny`, `merge`, `send_email`) is re-authenticated. The check also covers the caller's `oid` and workspace role. Section 3 explains that there is no per-project membership model in v1. The deployment is a single trusted team. Any allowlisted principal's role therefore applies workspace-wide. The action is also checked for single-use idempotency. It is verified against the persisted approval payload hash. That hash is recomputed from the stored request fields. Only then is the action forwarded to Hermes. SSE broadcasts are process-global in v1 except `approval.*` events, which are delivered only to owner-connected clients (nonces are likewise stripped for non-owners). Per-subscriber caps apply. Per-project event scoping is a recorded future decision, not a v1 control.
5. **Untrusted Data Boundary (Indirect Prompt Injection Defense):** All external content is wrapped in explicit untrusted-data delimiters. This covers Teams messages, file attachments, SharePoint documents, Outlook emails, and web pages. That content is never granted tool-approval authority or elevated instructions.

---

## 2. STRIDE threat model

| ID | Threat (STRIDE) | Attack Vector | Impact | Concrete Mitigations |
|---|---|---|---|---|
| **T-01** | **Spoofing** — Forged Bot Framework webhook | Attacker sends crafted POST requests to `https://<node>.ts.net/api/messages` pretending to be Microsoft Teams | Unauthorized agent execution / RCE on local Mac | Strict Bot Framework JWT verification with `jose` against the Bot Framework JWKS (Microsoft OpenID metadata); reject unsigned/expired tokens; enforce `serviceUrl` allowlist (`*.botframework.com`, `*.trafficmanager.net`). |
| **T-02** | **Spoofing / Elevation** — Unauthorized tenant or user | Another M365 user installs the manifest or calls `/api/v1/*` with a valid Entra token from another tenant or account | Access to private projects and local Mac agents | Single-tenant Entra app registration + hard-coded/configured `ALLOWED_TENANT_ID` and `ALLOWED_USER_OIDS` allowlist checked in middleware on every bot activity and API request. |
| **T-03** | **Tampering / Replay** — Replayed Adaptive Card approval | Replayed HTTP POST re-approves a destructive tool call or triggers duplicate execution | Unintended deletion, Git push, or external email | SQLite `processed_activities` + single-use cryptographic `approval_nonce` with expiration TTL; atomic `UPDATE ... WHERE status = 'pending'` state transition. |
| **T-04** | **Elevation of Privilege** — Indirect prompt injection via SharePoint / Teams / Email | Malicious text inside a SharePoint doc or Teams message instructs an agent to run `rm -rf`, exfiltrate `~/.ssh`, or email secrets | Local data exfiltration or host compromise | 1) Untrusted-content framing on all retrieved M365 data. 2) Standard Guardrails pause execution for human approval on privileged commands, external comms, M365 writes, and Git pushes. 3) Approval actions cannot be triggered by agent output. |
| **T-05** | **Tampering** — Cross-project contamination & working-tree corruption | Agent assigned to Project A writes into Project B's repo or overwrites uncommitted user work | Data leakage across projects; corrupted local Git state | Strict `ProjectContext` resolution on every request; mandatory isolated Git worktrees on per-task branches for all modifying tasks; path canonicalization + `realpath` boundary checks rejecting `..` traversal and symlinks escaping project root. |
| **T-06** | **Information Disclosure** — Secret or CoT leakage to Teams | Agent prints `.env` contents, API keys, or internal chain-of-thought into a Teams channel | Credential exposure in cloud chat logs | Output redaction filter (regex + entropy detectors for common tokens/keys) before any Teams delivery; strip internal reasoning blocks; profile scanner never reads secret files. |
| **T-07** | **Denial of Service** — Runaway autonomous loop or cost explosion | Agent messages trigger other agents indefinitely, or an external webhook floods `/api/messages` | CPU/memory exhaustion, API bill spike | Agent-originated messages never re-enter bot ingress. Caps include max delegation depth (default `3`), max discussion turns (default `12`), and per-project concurrency cap (default `3`). Also: per-request body limit (`1 MB`), rate limiting, and global `hermes pause` kill-switch. |
| **T-08** | **Tampering / Supply Chain** — Malicious file attachment or untrusted skill | Uploaded Teams attachment contains path traversal filename, oversized payload, or executable | Disk exhaustion or arbitrary file write | Strict attachment MIME/extension allowlist, max file size cap (`25 MB`), randomized quarantine filenames, and mandatory human approval before installing any new Hermes skill/plugin. |

---

## 3. Approval policy matrix (Standard Guardrails default)

| Operation Category | Default Policy | Cross-Surface Sync |
|---|---|---|
| Read local project repo / Git status / Kanban / SharePoint docs | **Allowed (Autonomous)** | Logged to audit trail |
| Code edits & local tests inside isolated task Git worktree | **Allowed (Autonomous)** | Visible in Execution Inspector |
| Git push, PR creation, or branch merge into main checkout | **Approval Required** | Teams Card + Tab + macOS Alert |
| Deleting files outside worktree, deleting projects/boards/resources | **Approval Required** | Teams Card + Tab + macOS Alert |
| SharePoint folder/document creation or permission changes | **Approval Required** | Teams Card + Tab + macOS Alert |
| Sending Outlook emails or calendar invites (drafting is allowed) | **Approval Required** | Teams Card + Tab + macOS Alert |
| Privileged shell commands, installing skills/plugins, modifying config | **Approval Required** | Teams Card + Tab + macOS Alert |

---

## 4. Credential & secret storage

- **macOS Keychain** (companion-managed; the service consumes env/`.env` only — Keychain-sourced by operator tooling) may store `BOT_APP_PASSWORD`, `HERMES_API_SERVER_KEY`, and any optional client secrets. The loopback diagnostics token is either `HERMES365_LOCAL_DIAG_TOKEN` from the environment or a generated owner-only file at `~/.hermes365/local-diag-token` (mode 0600). The companion may also store it in Keychain.
- **Never** commit tenant IDs, client IDs, bot secrets, or `.env` files to Git. Enforce this via `.gitignore` and automated secret scanning in CI.
- **HTTP Security Headers:** Strict Content Security Policy (`default-src 'self'`, explicit Teams `frame-ancestors`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, HSTS via TLS edge.
- **Audit Trail:** Append-only SQLite `audit_events` table recording actor (`oid`), project, action, target, approval ID, correlation ID, outcome, and timestamp.

## 5. Dependency decision: experimental `node:sqlite`

Persistence uses Node's built-in `node:sqlite` (`DatabaseSync` + backup API), which is still marked experimental on the pinned Node 22 line (an `ExperimentalWarning` is expected at startup). Decision: **accept for now, isolated** — every `node:sqlite` touch funnels through `Hermes365Store` in `packages/persistence` (including restore-file integrity probes via `probeDatabaseFile`), so a Node bump that changes or removes the API breaks in exactly one module, and the persistence + restore test subsets gate every bump in CI. Revisit if upstream stabilizes a replacement or removes the API: migrating to a native dependency (e.g. better-sqlite3) is a single-module swap behind the same store surface, traded against a new native build/packaging burden on macOS/Windows/Docker.

## 6. Shipped trust surfaces (posture record)

- **Setup wizard loopback server** (`apps/setup-ui/server.mjs`): binds `127.0.0.1` only — never a tunnel/public surface. Every `/api/*` call requires the per-launch random `x-setup-token` header, compared in constant time; the token is printed once in the launch URL fragment (`#token=…`, never sent to a server or log, stripped on load), which is a password while the server lives; responses carry CSP/nosniff/referrer headers. Environment state is reported masked/presence-only (secret values are never returned), and the wizard engine always runs non-interactively (`--yes`); stages needing a human open their own browser flows. `POST /api/stop` terminates the active run (SIGTERM, then SIGKILL).
- **Server-side Teams activity ping (ActivityFire)**: fires with an application-permission Graph token (`client_credentials`, scope `https://graph.microsoft.com/.default`) from the bot registration. `TeamsActivity.Send` (application) or `TeamsActivity.Send.User` (resource-specific, per-user consent) must be granted on that registration — `docs/SETUP.md` §3 covers consent procedurally; this section records the runtime posture. Recipients are resolved per fire (env allowlist ∪ owner-role principals; no separate persisted recipient list). Failures are per-recipient isolated with bounded retries (30s / 2m / 10m, failed recipients only), dedupe is marked only after a successful send, and every failure is logged and swallowed — the in-app approval queue remains authoritative and the ping is a courtesy surface. With bot credentials absent it disables with a named-missing-pieces warning, never silently.
- **Unauthenticated probe contract (`/healthz`, `/readyz`)**: both endpoints are public by design (tunnel/platform probes and the local companion need them) and exempt from Entra auth and the per-IP rate limiter. The contract is booleans only: `/healthz` returns `{status:"ok"}`; `/readyz` returns `{status, hermesReachable, dbIntegrityOk}` — never counts, paths, versions, or error detail (integrity issue counts stay behind authenticated detailed health). The exemption is safe because responses carry no information advantage and cannot be amplified (fixed tiny payloads); authenticated API surfaces remain limited (120/min/IP pre-auth, 300/min/OID post-auth).
