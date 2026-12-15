# Contributing to Hermes 365

Contributions are welcome under the Microsoft 365 & Power Platform Community (PnP) guidelines.

## Engineering rules

1. **Do not fork Hermes core:** Communicate strictly through documented Hermes HTTP/SSE/CLI interfaces or a thin plugin under `plugins/hermes365/`.
2. **Keep security fail-closed:** Every inbound Teams activity and `/api/v1/*` request must validate JWT signatures and enforce tenant and user allowlists. Never commit `.env`, tenant IDs, or credentials.
3. **Follow Fluent UI v9 and WCAG 2.2 AA:** Use `@fluentui/react-components` semantic tokens synced to Teams Light, Dark, and High-Contrast themes.
4. **Support macOS and Windows:** Keep Node.js code cross-platform (use `node:path` and `node:os` rather than hardcoded Unix paths), and provide PowerShell equivalents for shell scripts.
5. **Run all checks before opening a PR:** Run `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, Playwright e2e (`pnpm exec playwright test`), and (on macOS) `cd apps/macos && swift test`. CI additionally enforces `biome format .`, coverage floors, `pnpm licenses:check`, and the SBOM/provenance steps — mirror them locally to avoid red main builds. Clearly distinguish mocked tests from live M365 tenant checks.
6. **Keep dependency licenses allowlisted:** Both CI jobs run `node scripts/check-licenses.mjs` (deny-by-default) after the audit step. A new license string in the dependency tree fails the build until a human reviews it and extends the allowlist in that script. Run it locally with `pnpm licenses:check`.
