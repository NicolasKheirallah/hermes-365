# Contributing to Hermes 365

Contributions are welcome under the Microsoft 365 & Power Platform Community (PnP) guidelines.

## Quickstart (dev environment)

```bash
pnpm install           # workspace install (Node >= 22.13, see .nvmrc)
pnpm setup:dry         # dry-run the provisioning wizard (no writes)
pnpm check             # lint + format check + typecheck + unit tests
pnpm test:coverage     # coverage ratchet (per-package floors in vitest.config.ts)
pnpm test:e2e          # Playwright against fixture-mocked APIs (mocked, not live)
pnpm test:live         # smoke checks against YOUR running service + local Hermes
cd apps/macos && swift test   # macOS companion (macOS only)
```

Single-command gate: `pnpm check`. Formatting: `pnpm format` (Biome).
Read `ARCHITECTURE.md`, `SECURITY.md`, `DESIGN.md`, and `docs/adr/0001-*`
before structural changes. Operations failures: `docs/RUNBOOK.md`.

## Conventions

- **Branches/commits:** short imperative commits (`fix(web): restore focus after palette escape`); one logical change per commit.
- **Tests:** mocked unit/contract (`pnpm test`) vs live tenant checks are kept distinct and labelled (AGENTS.md §6); never claim live verification from mocked runs.
- **Docs in the same change:** behavior changes update README/ARCHITECTURE/DESIGN/SECURITY as applicable; version claims stay single-sourced (`SERVICE_VERSION` in contracts vs root `package.json`, parity-tested).
- **Reviews:** maintainer review focused on fail-closed security (AGENTS.md §3), Fluent/WCAG conformance (DESIGN.md), and evidence-backed claims in `docs/design-scorecard.md`.

## Engineering rules

1. **Do not fork Hermes core:** Communicate strictly through documented Hermes HTTP/SSE/CLI interfaces or a thin plugin under `plugins/hermes365/`.
2. **Keep security fail-closed:** Every inbound Teams activity and `/api/v1/*` request must validate JWT signatures and enforce tenant and user allowlists. Never commit `.env`, tenant IDs, or credentials.
3. **Follow Fluent UI v9 and WCAG 2.2 AA:** Use `@fluentui/react-components` semantic tokens synced to Teams Light, Dark, and High-Contrast themes.
4. **Support macOS and Windows:** Keep Node.js code cross-platform (use `node:path` and `node:os` rather than hardcoded Unix paths), and provide PowerShell equivalents for shell scripts.
5. **Run all checks before opening a PR:** Run `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, Playwright e2e (`pnpm exec playwright test`), and (on macOS) `cd apps/macos && swift test`. CI additionally enforces `biome format .`, coverage floors, `pnpm licenses:check`, and the SBOM/provenance steps — mirror them locally to avoid red main builds. Clearly distinguish mocked tests from live M365 tenant checks.
6. **Keep dependency licenses allowlisted:** Both CI jobs run `node scripts/check-licenses.mjs` (deny-by-default) after the audit step. A new license string in the dependency tree fails the build until a human reviews it and extends the allowlist in that script. Run it locally with `pnpm licenses:check`.
