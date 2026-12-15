import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

/**
 * E2E harness: boots the real integration service (built dist required;
 * run `pnpm build` first) on a scratch port with synthetic env and a
 * throwaway SQLite DB, then drives the served SPA with mocked /api/v1
 * fixtures. No real Entra/Hermes credentials are involved.
 */
const port = 4178;

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 45_000,
  workers: 1,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    colorScheme: "dark",
    reducedMotion: "reduce",
  },
  webServer: {
    // `exec` so a shell-spawned launcher replaces itself with node: teardown
    // SIGTERM then reaches the service (its graceful-shutdown handler) instead
    // of orphaning it as a zombie still listening on the scratch port.
    command: "exec node services/integration/dist/index.js",
    url: `http://127.0.0.1:${port}/healthz`,
    reuseExistingServer: false,
    timeout: 30_000,
    env: {
      HERMES365_HOST: "127.0.0.1",
      HERMES365_PORT: String(port),
      HERMES365_LOCAL_DIAG_PORT: "4179",
      HERMES365_DB_PATH: join(tmpdir(), `hermes365-e2e-${process.pid}.db`),
      HERMES365_PUBLIC_BASE_URL: "https://e2e.example.ts.net",
      HERMES_HOME: join(tmpdir(), "hermes365-e2e-home"),
      HERMES_GATEWAY_URL: "http://127.0.0.1:9",
      HERMES_API_SERVER_KEY: "e2e-key-at-least-16-chars",
      ENTRA_TENANT_ID: "11111111-1111-1111-1111-111111111111",
      ENTRA_CLIENT_ID: "22222222-2222-2222-2222-222222222222",
      ALLOWED_TENANT_ID: "11111111-1111-1111-1111-111111111111",
      ALLOWED_USER_OIDS: "33333333-3333-3333-3333-333333333333",
      BOT_APP_ID: "22222222-2222-2222-2222-222222222222",
      BOT_APP_PASSWORD: "e2e-bot-password",
      BOT_TENANT_ID: "11111111-1111-1111-1111-111111111111",
      TUNNEL_PROVIDER: "none",
      HERMES365_LOG_LEVEL: "error",
    },
  },
});
