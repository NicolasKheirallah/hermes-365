import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const SERVER = join(REPO_ROOT, "apps", "setup-ui", "server.mjs");
const FAKE_SECRET = "ui-test-secret-must-not-leak";

let server: ChildProcess;
let baseUrl = "";
let token = "";

async function waitForUrl(child: ChildProcess, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const out = (child.stdout as unknown as { _buf?: string })?._buf ?? "";
    void out;
    if (baseUrl) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("setup-ui server did not print its URL in time");
}

beforeAll(async () => {
  const tmp = mkdtempSync(join(tmpdir(), "h365-setup-ui-test-"));
  const home = join(tmp, "home");
  mkdirSync(join(home, ".hermes", "profiles", "alpha"), { recursive: true });
  mkdirSync(join(home, ".hermes", "profiles", "beta"), { recursive: true });
  const envPath = join(tmp, "repo.env");
  writeFileSync(
    envPath,
    [
      "ENTRA_CLIENT_ID=00000000-0000-0000-0000-000000000000",
      "BOT_APP_ID=00000000-0000-0000-0000-000000000000",
      `BOT_APP_PASSWORD=${FAKE_SECRET}`,
      "HERMES365_PUBLIC_BASE_URL=https://fixture.tail1234.ts.net",
      "TUNNEL_PROVIDER=tailscale",
      "",
    ].join("\n"),
  );
  server = spawn(process.execPath, [SERVER, "--port", "0"], {
    cwd: REPO_ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      HERMES365_SETUP_UI_HOME: home,
      HERMES365_SETUP_UI_ENV_PATH: envPath,
      HERMES365_SETUP_NO_GATEWAY_RESTART: "1",
    },
  });
  let captured = "";
  server.stdout?.on("data", (d) => {
    captured += String(d);
    const m = /http:\/\/127\.0\.0\.1:(\d+)\/\?token=([0-9a-f]+)/.exec(captured);
    if (m) {
      baseUrl = `http://127.0.0.1:${m[1]}`;
      token = m[2] ?? "";
    }
  });
  await waitForUrl(server, 90000);
}, 120000);

afterAll(() => {
  server?.kill();
});

describe("setup-ui server", () => {
  it("rejects /api/state without the launch token", async () => {
    const res = await fetch(`${baseUrl}/api/state`);
    expect(res.status).toBe(401);
  }, 30000);

  it("serves masked detection state without leaking secrets", async () => {
    const res = await fetch(`${baseUrl}/api/state`, { headers: { "x-setup-token": token } });
    expect(res.status).toBe(200);
    const raw = await res.text();
    expect(raw).not.toContain(FAKE_SECRET);
    expect(raw).not.toContain("00000000-0000-0000-0000-000000000000");
    const body = JSON.parse(raw) as {
      tools: Array<{ name: string }>;
      modeDetected: string;
      hermesProfiles: number;
      env: { botSecretPresent: boolean; entraConfigured: boolean };
    };
    expect(body.tools.map((t) => t.name)).toEqual(["node", "pnpm", "hermes", "az", "tailscale", "git"]);
    expect(body.modeDetected).toBe("full");
    expect(body.hermesProfiles).toBe(2);
    expect(body.env.botSecretPresent).toBe(true);
    expect(body.env.entraConfigured).toBe(false);
  }, 60000);

  it("streams a wizard dry-run to completion (SSE)", async () => {
    const res = await fetch(`${baseUrl}/api/run`, {
      method: "POST",
      headers: { "x-setup-token": token, "Content-Type": "application/json" },
      body: JSON.stringify({ dryRun: true }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("Stage 1/8");
    expect(text).toContain('"type":"done","code":0');
    expect(text).not.toContain(FAKE_SECRET);
  }, 120000);

  it("passes publicDomain + tunnelProvider through to the wizard", async () => {
    const res = await fetch(`${baseUrl}/api/run`, {
      method: "POST",
      headers: { "x-setup-token": token, "Content-Type": "application/json" },
      body: JSON.stringify({ dryRun: true, publicDomain: "custom.example.ts.net", tunnelProvider: "cloudflare" }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("custom.example.ts.net");
    expect(text).toContain("configured outside this wizard");
    expect(text).toContain('"type":"done","code":0');
  }, 120000);

  it("reports not-running on stop when idle", async () => {
    const res = await fetch(`${baseUrl}/api/stop`, {
      method: "POST",
      headers: { "x-setup-token": token },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { stopped: boolean };
    expect(body.stopped).toBe(false);
  }, 30000);
});
