import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SERVICE_VERSION } from "@hermes365/contracts";
import { loadConfigFromEnv } from "../services/integration/src/config.js";

const TENANT = "11111111-1111-1111-1111-111111111111";
const CLIENT = "22222222-2222-2222-2222-222222222222";
const OID = "33333333-3333-3333-3333-333333333333";
const ZERO = "00000000-0000-0000-0000-000000000000";

function baseEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    ENTRA_TENANT_ID: TENANT,
    ENTRA_CLIENT_ID: CLIENT,
    ALLOWED_TENANT_ID: TENANT,
    ALLOWED_USER_OIDS: OID,
    HERMES_API_SERVER_KEY: "test-key-at-least-16-chars",
    TUNNEL_PROVIDER: "none",
    ...overrides,
  };
}

describe("loadConfigFromEnv identity validation", () => {
  it("accepts a well-formed loopback config", () => {
    const cfg = loadConfigFromEnv(baseEnv());
    expect(cfg.entraTenantId).toBe(TENANT);
    expect(cfg.allowedUserOids).toEqual([OID]);
  });

  it("rejects non-GUID tenant/client/oid values at startup", () => {
    expect(() => loadConfigFromEnv(baseEnv({ ENTRA_TENANT_ID: "not-a-guid" }))).toThrow(/ENTRA_TENANT_ID/);
    expect(() => loadConfigFromEnv(baseEnv({ ENTRA_CLIENT_ID: "nope" }))).toThrow(/ENTRA_CLIENT_ID/);
    expect(() => loadConfigFromEnv(baseEnv({ ALLOWED_USER_OIDS: "abc" }))).toThrow(/ALLOWED_USER_OIDS/);
  });

  it("rejects all-zeros placeholder GUIDs behind a tunnel, allows them loopback-only", () => {
    expect(() =>
      loadConfigFromEnv(
        baseEnv({
          TUNNEL_PROVIDER: "tailscale",
          HERMES365_PUBLIC_BASE_URL: "https://mac.example.ts.net",
          ENTRA_TENANT_ID: ZERO,
          ALLOWED_TENANT_ID: ZERO,
        }),
      ),
    ).toThrow(/all-zeros placeholder/);
    // Loopback setup-wizard mode writes placeholder ids with TUNNEL_PROVIDER=none.
    expect(() => loadConfigFromEnv(baseEnv({ ENTRA_TENANT_ID: ZERO, ALLOWED_TENANT_ID: ZERO }))).not.toThrow();
  });

  it("rejects ALLOWED_TENANT_ID != ENTRA_TENANT_ID (issuer mismatch would deny everyone)", () => {
    expect(() => loadConfigFromEnv(baseEnv({ ALLOWED_TENANT_ID: "44444444-4444-4444-4444-444444444444" }))).toThrow(
      /ALLOWED_TENANT_ID must equal ENTRA_TENANT_ID/,
    );
  });

  it("rejects diag port collision and http public URL behind a tunnel", () => {
    expect(() => loadConfigFromEnv(baseEnv({ HERMES365_LOCAL_DIAG_PORT: "3978" }))).toThrow(
      /HERMES365_LOCAL_DIAG_PORT must differ/,
    );
    expect(() =>
      loadConfigFromEnv(baseEnv({ TUNNEL_PROVIDER: "cloudflare", HERMES365_PUBLIC_BASE_URL: "http://127.0.0.1:3978" })),
    ).toThrow(/must use https:\/\//);
  });

  it("rejects a non-GUID BOT_APP_ID when set", () => {
    expect(() => loadConfigFromEnv(baseEnv({ BOT_APP_ID: "bot-id" }))).toThrow(/BOT_APP_ID/);
  });

  it("rejects zero/non-GUID bot identity behind a tunnel (passes startup gate, dies at first bot call otherwise)", () => {
    const tunnelEnv = {
      TUNNEL_PROVIDER: "tailscale" as const,
      HERMES365_PUBLIC_BASE_URL: "https://mac.example.ts.net",
    };
    expect(() => loadConfigFromEnv(baseEnv({ ...tunnelEnv, BOT_APP_ID: ZERO }))).toThrow(/all-zeros placeholder/);
    expect(() => loadConfigFromEnv(baseEnv({ ...tunnelEnv, BOT_TENANT_ID: ZERO }))).toThrow(/all-zeros placeholder/);
    expect(() => loadConfigFromEnv(baseEnv({ ...tunnelEnv, BOT_TENANT_ID: "not-a-guid" }))).toThrow(/BOT_TENANT_ID/);
    expect(() => loadConfigFromEnv(baseEnv({ ...tunnelEnv, ENTRA_CLIENT_ID: ZERO }))).toThrow(
      /all-zeros placeholder/,
    );
    expect(() => loadConfigFromEnv(baseEnv({ ...tunnelEnv, ALLOWED_USER_OIDS: ZERO }))).toThrow(
      /all-zeros placeholder/,
    );
  });

  it("accepts uppercase-equal tenant GUIDs and https behind a tunnel", () => {
    const upper = TENANT.toUpperCase();
    expect(() =>
      loadConfigFromEnv(
        baseEnv({
          TUNNEL_PROVIDER: "tailscale",
          HERMES365_PUBLIC_BASE_URL: "https://mac.example.ts.net",
          ALLOWED_TENANT_ID: upper,
        }),
      ),
    ).not.toThrow();
  });
});

describe("version single-source parity", () => {
  it("SERVICE_VERSION equals the root package.json version", () => {
    const rootPkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      version: string;
    };
    expect(SERVICE_VERSION).toBe(rootPkg.version);
  });
});
