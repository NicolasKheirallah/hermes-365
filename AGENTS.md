# AGENTS.md: Engineering Guidelines for Hermes 365

## Core constraints
1. **Never modify Hermes core** (`~/.hermes/hermes-agent`). Communicate strictly via Hermes v0.23.1's HTTP/SSE gateway API (`/p/{profile}/...`), native CLI (`hermes kanban`, `hermes project`, `hermes worktree`), or a thin plugin under `plugins/hermes365/`.
2. **Never read or expose Hermes secrets:** Profile discovery/scanners must never read `.env`, `auth.json`, or `vault/` files inside `~/.hermes/` (sole exception: the interactive setup wizard provisioning `API_SERVER_KEY` lines, per SECURITY.md §1.2). Never send raw chain-of-thought or credentials to Teams.
3. **Fail-Closed Security:** Every inbound Bot activity and `/api/v1/*` call must validate JWT signatures and enforce `ALLOWED_TENANT_ID` + `ALLOWED_USER_OIDS`. Never treat Tailscale Funnel or any tunnel as authentication.
4. **Git Worktree Isolation:** Modifying agent tasks must execute in dedicated Git worktrees on task branches; never modify the user's active main checkout without approval.
5. **Fluent UI v9 + DESIGN.md:** All web/Teams UI must use `@fluentui/react-components` semantic tokens synced to Teams theme context (`teamsLightTheme`, `teamsDarkTheme`, `teamsHighContrastTheme`) and adhere strictly to `DESIGN.md` and WCAG 2.2 AA.
6. **Honest Testing & Observability:** Clearly distinguish mocked unit/contract tests from live M365/Hermes integration tests, and tag all telemetry values as `measured`, `estimated`, or `unavailable`.

## Monorepo conventions
- Package manager: `pnpm` workspaces (`apps/*`, `services/*`, `packages/*`).
- Language: TypeScript (strict mode, ESM) for Node.js & React; Swift 6 / SwiftPM for `apps/macos`.
- Validation: Zod schemas in `packages/contracts` are the single source of truth for runtime validation; the OpenAPI document served at `/api/v1/openapi.json` is a hand-maintained registry kept in method-level parity with the routes (enforced by test); request payloads are Zod-validated server-side, while client response parsers cover health/agents/projects with warn-and-degrade fallback (other responses pass through typed).
- Reference Docs: Read `ARCHITECTURE.md`, `SECURITY.md`, `DESIGN.md`, and `docs/adr/0001-hermes-365-architecture.md` before making structural changes.
