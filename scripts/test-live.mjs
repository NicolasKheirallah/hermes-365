#!/usr/bin/env node
/**
 * Live SMOKE harness (pnpm test:live) — explicitly NOT full live verification.
 * Validates the real local Hermes 365 integration service, loopback diagnostics,
 * Hermes gateway reachability, and public ingress health without mutating state.
 * Does NOT prove: valid-Entra-token acceptance (opt-in via HERMES365_LIVE_TOKEN,
 * below), Bot webhook round-trip, Graph calls, or Teams delivery. Those need a
 * real tenant and are listed in docs/SETUP.md as manual verification steps.
 */

const localBase = process.env.HERMES365_LOCAL_URL || "http://127.0.0.1:3978";
const diagBase = process.env.HERMES365_DIAG_URL || "http://127.0.0.1:3979";

// Loopback diagnostics are token-protected; resolve the token the same way
// the macOS companion does (env override, then the generated token file).
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
const diagToken =
  process.env.HERMES365_LOCAL_DIAG_TOKEN ||
  (existsSync(join(homedir(), ".hermes365", "local-diag-token"))
    ? readFileSync(join(homedir(), ".hermes365", "local-diag-token"), "utf8").trim()
    : "");

async function check(name, fn) {
  try {
    const detail = await fn();
    console.log(`PASS  ${name}${detail ? `: ${detail}` : ""}`);
    return true;
  } catch (err) {
    console.error(`FAIL  ${name}: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

/** Labelled skip: neither pass nor fail (excluded from the exit-code tally). */
function skip(name, why) {
  console.log(`SKIP  ${name}: ${why}`);
  return null;
}

async function main() {
  const results = [];

  results.push(
    await check("Public /healthz on integration service", async () => {
      const res = await fetch(`${localBase}/healthz`, { signal: AbortSignal.timeout(5_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (body.status !== "ok") throw new Error(`Unexpected status: ${JSON.stringify(body)}`);
      return "200 OK";
    })
  );

  results.push(
    await check("Public /app/ serves SPA HTML", async () => {
      const res = await fetch(`${localBase}/app/`, { signal: AbortSignal.timeout(5_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      if (!html.includes("<div id=\"root\">")) throw new Error("Missing #root mount");
      return `${html.length} bytes`;
    })
  );

  results.push(
    await check("Fail-closed auth on /api/v1/agents", async () => {
      const res = await fetch(`${localBase}/api/v1/agents`, { signal: AbortSignal.timeout(5_000) });
      if (res.status !== 401) throw new Error(`Expected 401 without token, got ${res.status}`);
      return "401 Unauthorized (fail-closed verified)";
    })
  );

  results.push(
    await check("Loopback /local/diagnostics & Hermes Gateway", async () => {
      const res = await fetch(`${diagBase}/local/diagnostics`, {
        headers: diagToken ? { Authorization: `Bearer ${diagToken}` } : {},
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (!body.hermes?.gatewayReachable) {
        throw new Error("Hermes gateway unreachable on 127.0.0.1:8642");
      }
      return `Hermes ${body.hermes.hermesVersion}, ${body.discoveredAgentsCount?.value ?? 0} agents, tunnel=${body.tunnel?.provider} (${body.tunnel?.connected ? "connected" : "local"})`;
    })
  );

  // Opt-in authenticated check: mint a real Entra token for the SPA client
  // (browser MSAL session) and pass it as HERMES365_LIVE_TOKEN.
  const liveToken = process.env.HERMES365_LIVE_TOKEN || "";
  if (liveToken) {
    results.push(
      await check("Authenticated GET /api/v1/agents with live Entra token", async () => {
        const res = await fetch(`${localBase}/api/v1/agents`, {
          headers: { Authorization: `Bearer ${liveToken}` },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.json();
        return `${Array.isArray(body.agents) ? body.agents.length : "?"} agents`;
      }),
    );
  } else {
    results.push(skip("Authenticated GET /api/v1/agents", "set HERMES365_LIVE_TOKEN to a real Entra access token"));
  }

  results.push(
    await check("Readiness /readyz", async () => {
      const res = await fetch(`${localBase}/readyz`);
      const body = await res.json().catch(() => ({}));
      if (res.status !== 200 && res.status !== 503) throw new Error(`HTTP ${res.status}`);
      return `HTTP ${res.status} ready=${body.ready === true}`;
    }),
  );

  const counted = results.filter((r) => r !== null);
  const passed = counted.filter(Boolean).length;
  console.log(`\nLive smoke: ${passed}/${counted.length} checks passed (${results.length - counted.length} skipped).`);
  process.exit(passed === counted.length ? 0 : 1);
}

main();
