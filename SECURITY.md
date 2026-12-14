# Hermes 365 — Security Architecture & Threat Model

**Classification:** Privileged Local-First Agent Control Plane  
**Default Posture:** Secure-by-Default, Single-Tenant, Single-Owner Allowlist, Fail-Closed

---

## 1. Security Invariants (Non-Negotiable)

1. **Zero Public Exposure of Hermes Core:** The local Hermes gateway (`api_server.py`) remains bound strictly to loopback (`127.0.0.1`) with a strong `API_SERVER_KEY` (stored in macOS Keychain). Tailscale Funnel / tunnels terminate exclusively at the Hermes 365 Integration Service.
2. **Never Read or Transmit Hermes Secrets:** Hermes 365's profile scanner strictly ignores `.env`, `auth.json`, `vault/`, and token caches inside `~/.hermes/`. Internal chain-of-thought, raw environment variables, and credentials are never sent to Microsoft Teams.
3. **Fail-Closed Authentication & Authorization:**
   - Every `/api/messages` request must pass Bot Framework JWT signature, issuer, audience, and timestamp validation **plus** Tenant ID (`tid`) and Owner Object ID (`oid`) allowlist checks.
   - Every `/api/v1/*` request must pass Entra ID JWT signature validation (against Entra JWKS), audience check, and Tenant/Owner allowlist checks.
   - A tunnel (Tailscale Funnel / Cloudflare) is **never** treated as an authentication or authorization boundary.
4. **Backend-Verified Approvals:** Every Adaptive Card action (`approve`, `deny`, `merge`, `send_email`) is re-authenticated, checked against the caller's `oid` and project role, checked for single-use idempotency, and verified against the original pending approval payload hash before forwarding to Hermes.
5. **Untrusted Data Boundary (Indirect Prompt Injection Defense):** All external content—Teams messages, file attachments, SharePoint documents, Outlook emails, web pages—is wrapped in explicit untrusted-data delimiters and **never** granted tool-approval authority or elevated instructions.

---

## 2. STRIDE Threat Model

| ID | Threat (STRIDE) | Attack Vector | Impact | Concrete Mitigations |
|---|---|---|---|---|
| **T-01** | **Spoofing** — Forged Bot Framework webhook | Attacker sends crafted POST requests to `https://<node>.ts.net/api/messages` pretending to be Microsoft Teams | Unauthorized agent execution / RCE on local Mac | Strict Bot Framework JWT verification via `@microsoft/teams.apps` against Microsoft OpenID metadata; reject unsigned/expired tokens; enforce `serviceUrl` allowlist (`*.botframework.com`, `*.trafficmanager.net`). |
| **T-02** | **Spoofing / Elevation** — Unauthorized tenant or user | Another M365 user installs the manifest or calls `/api/v1/*` with a valid Entra token from another tenant or account | Access to private projects and local Mac agents | Single-tenant Entra app registration + hard-coded/configured `ALLOWED_TENANT_ID` and `ALLOWED_USER_OIDS` allowlist checked in middleware on every bot activity and API request. |
| **T-03** | **Tampering / Replay** — Replayed Adaptive Card approval | Replayed HTTP POST re-approves a destructive tool call or triggers duplicate execution | Unintended deletion, Git push, or external email | SQLite `processed_activities` + single-use cryptographic `approval_nonce` with expiration TTL; atomic `UPDATE ... WHERE status = 'pending'` state transition. |
| **T-04** | **Elevation of Privilege** — Indirect prompt injection via SharePoint / Teams / Email | Malicious text inside a SharePoint doc or Teams message instructs an agent to run `rm -rf`, exfiltrate `~/.ssh`, or email secrets | Local data exfiltration or host compromise | 1) Untrusted-content framing on all retrieved M365 data; 2) Standard Guardrails pause execution for human approval on privileged commands, external comms, M365 writes, and Git pushes; 3) Approval actions cannot be triggered by agent output. |
| **T-05** | **Tampering** — Cross-project contamination & working-tree corruption | Agent assigned to Project A writes into Project B's repo or overwrites uncommitted user work | Data leakage across projects; corrupted local Git state | Strict `ProjectContext` resolution on every request; mandatory isolated Git worktrees on per-task branches for all modifying tasks; path canonicalization + `realpath` boundary checks rejecting `..` traversal and symlinks escaping project root. |
| **T-06** | **Information Disclosure** — Secret or CoT leakage to Teams | Agent prints `.env` contents, API keys, or internal chain-of-thought into a Teams channel | Credential exposure in cloud chat logs | Output redaction filter (regex + entropy detectors for common tokens/keys) before any Teams delivery; strip internal reasoning blocks; profile scanner never reads secret files. |
| **T-07** | **Denial of Service** — Runaway autonomous loop or cost explosion | Agent messages trigger other agents indefinitely, or an external webhook floods `/api/messages` | CPU/memory exhaustion, API bill spike | Agent-originated messages never re-enter bot ingress; max delegation depth (default `3`), max discussion turns (default `12`), per-project concurrency cap (default `3`), per-request body limit (`1 MB`), rate limiting, and global `hermes pause` kill-switch. |
| **T-08** | **Tampering / Supply Chain** — Malicious file attachment or untrusted skill | Uploaded Teams attachment contains path traversal filename, oversized payload, or executable | Disk exhaustion or arbitrary file write | Strict attachment MIME/extension allowlist, max file size cap (`25 MB`), randomized quarantine filenames, and mandatory human approval before installing any new Hermes skill/plugin. |

---

## 3. Approval Policy Matrix (Standard Guardrails Default)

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

## 4. Credential & Secret Storage

- **macOS Keychain** (primary on macOS) stores `BOT_APP_PASSWORD`, `HERMES_API_SERVER_KEY`, local companion IPC token, and any optional client secrets.
- **Never** commit tenant IDs, client IDs, bot secrets, or `.env` files to Git; enforce via `.gitignore` and automated secret scanning in CI.
- **HTTP Security Headers:** Strict Content Security Policy (`default-src 'self'`, explicit Teams `frame-ancestors`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, HSTS via TLS edge.
- **Audit Trail:** Append-only SQLite `audit_events` table recording actor (`oid`), project, action, target, approval ID, correlation ID, outcome, and timestamp.
