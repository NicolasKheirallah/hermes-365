import { describe, expect, it } from "vitest";
import { loadConfigFromEnv } from "../services/integration/src/config.js";

function envWithPrices(raw: string | undefined): NodeJS.ProcessEnv {
  return {
    ENTRA_TENANT_ID: "11111111-1111-1111-1111-111111111111",
    ENTRA_CLIENT_ID: "22222222-2222-2222-2222-222222222222",
    ALLOWED_USER_OIDS: "33333333-3333-3333-3333-333333333333",
    HERMES_API_SERVER_KEY: "test-key-at-least-16-chars",
    // Loopback-only: default http://127.0.0.1 public URL is legal only with tunnel off.
    TUNNEL_PROVIDER: "none",
    ...(raw !== undefined ? { HERMES365_TOKEN_PRICES_JSON: raw } : {}),
  };
}

describe("loadConfigFromEnv token prices", () => {
  it("leaves tokenPrices undefined when unset", () => {
    expect(loadConfigFromEnv(envWithPrices(undefined)).tokenPrices).toBeUndefined();
  });

  it("parses a valid price table", () => {
    const config = loadConfigFromEnv(envWithPrices('{"deepseek-v4":{"input":0.5,"output":1.5,"cacheRead":0.05}}'));
    expect(config.tokenPrices).toEqual({ "deepseek-v4": { input: 0.5, output: 1.5, cacheRead: 0.05 } });
  });

  it("fails fast with a clear error on malformed JSON", () => {
    expect(() => loadConfigFromEnv(envWithPrices("{not json"))).toThrow(/not valid JSON/);
  });

  it("rejects negative or missing price fields via schema", () => {
    expect(() => loadConfigFromEnv(envWithPrices('{"m":{"input":-1,"output":1}}'))).toThrow();
    expect(() => loadConfigFromEnv(envWithPrices('{"m":{"input":1}}'))).toThrow();
  });
});
