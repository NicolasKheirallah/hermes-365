import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { describe, expect, it } from "vitest";

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = (srv.address() as { port: number }).port;
      srv.close(() => resolve(port));
    });
  });
}

async function startServer(port: number): Promise<{ child: ChildProcess; token: string }> {
  const child = spawn(process.execPath, ["apps/setup-ui/server.mjs", "--port", String(port)], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const token = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("setup server did not print launch URL")), 15_000);
    let buf = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      const m = /token=([a-f0-9]{64})/.exec(buf);
      if (m?.[1]) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`setup server exited early (${code}): ${buf}`));
    });
  });
  return { child, token };
}

async function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise<void>((r) => child.once("exit", () => r())),
    new Promise<void>((r) => setTimeout(r, 5_000).unref?.()),
  ]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

describe("setup-ui server (loopback wizard API)", () => {
  it("rejects unauthenticated API calls and serves state with the launch token", async () => {
    const port = await freePort();
    const { child, token } = await startServer(port);
    try {
      const noAuth = await fetch(`http://127.0.0.1:${port}/api/state`);
      expect(noAuth.status).toBe(401);

      const res = await fetch(`http://127.0.0.1:${port}/api/state`, {
        headers: { "x-setup-token": token },
      });
      expect(res.status).toBe(200);
      // Security headers on wizard responses (audit SEC-7).
      expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      const state = (await res.json()) as {
        tools: Array<{ name: string; ok: boolean }>;
        modeDetected: string;
        env: { botSecretPresent: boolean; hermesKeyPresent: boolean; entraClientIdMasked: string | null };
      };
      expect(state.tools.map((t) => t.name)).toEqual(
        expect.arrayContaining(["node", "pnpm", "hermes", "az", "tailscale", "git"]),
      );
      expect(["full", "existing"]).toContain(state.modeDetected);
      // Secrets are presence-only / masked, never raw values.
      expect(typeof state.env.botSecretPresent).toBe("boolean");
      expect(typeof state.env.hermesKeyPresent).toBe("boolean");
      if (state.env.entraClientIdMasked) expect(state.env.entraClientIdMasked).not.toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      await stopServer(child);
    }
  }, 60_000);

  it("streams a dry-run tools stage over SSE and rejects traversal", async () => {
    const port = await freePort();
    const { child, token } = await startServer(port);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/run`, {
        method: "POST",
        headers: { "x-setup-token": token, "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun: true, only: ["tools"] }),
      });
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toContain('"type":"stage"');
      expect(text).toContain('"type":"done"');

      const traversal = await fetch(`http://127.0.0.1:${port}/../server.mjs`, { redirect: "manual" });
      expect(traversal.status).toBe(404);
    } finally {
      await stopServer(child);
    }
  }, 120_000);

  it("rejects a concurrent run with 409 while one is in flight (TEST-8)", async () => {
    const port = await freePort();
    const { child, token } = await startServer(port);
    try {
      const headers = { "x-setup-token": token, "Content-Type": "application/json" };
      const first = fetch(`http://127.0.0.1:${port}/api/run`, {
        method: "POST",
        headers,
        body: JSON.stringify({ dryRun: true, only: ["tools", "mode", "hermes"] }),
      });
      // Headers resolve once the run begins streaming; the run is in flight
      // until its SSE body completes, so the next POST must 409.
      const firstRes = await first;
      expect(firstRes.status).toBe(200);
      const second = await fetch(`http://127.0.0.1:${port}/api/run`, {
        method: "POST",
        headers,
        body: JSON.stringify({ dryRun: true, only: ["tools"] }),
      });
      expect(second.status).toBe(409);
      const firstText = await firstRes.text();
      expect(firstText).toContain('"type":"done"');
    } finally {
      await stopServer(child);
    }
  }, 180_000);
});
