## What changed

<!-- One logical change. Reference the issue/design round if applicable. -->

## Verification (evidence, not claims)

- [ ] `pnpm check` (lint + format + typecheck + unit tests) green
- [ ] `pnpm test:coverage` floors still met
- [ ] `pnpm test:e2e` green (mocked fixtures — say so; do not claim live verification)
- [ ] Live checks performed (list exactly what was verified against a real tenant/gateway, or "none")
- [ ] `cd apps/macos && swift test` (if macOS companion touched)

## Security / honesty checklist

- [ ] Fail-closed behavior preserved (JWT + allowlists; no tunnel-as-auth)
- [ ] No secrets, tenant IDs, or raw chain-of-thought in the diff or PR text
- [ ] Telemetry values tagged `measured` / `estimated` / `unavailable`
- [ ] Docs updated in the same change (README / ARCHITECTURE / DESIGN / SECURITY / scorecard as applicable)
