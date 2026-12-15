#!/usr/bin/env node
/**
 * Live integration smoke harness (pnpm test:live).
 * Validates the real local Hermes 365 integration service, loopback diagnostics,
 * Hermes gateway reachability, and public ingress health without mutating state.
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

async function main() {
  const results = [];

  results.push(
    await check("Public /healthz on integration service", async () => {
      const res = await fetch(`${localBase}/healthz`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (body.status !== "ok") throw new Error(`Unexpected status: ${JSON.stringify(body)}`);
      return "200 OK";
    })
  );

  results.push(
    await check("Public /app/ serves SPA HTML", async () => {
      const res = await fetch(`${localBase}/app/`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      if (!html.includes("<div id=\"root\">")) throw new Error("Missing #root mount");
      return `${html.length} bytes`;
    })
  );

  results.push(
    await check("Fail-closed auth on /api/v1/agents", async () => {
      const res = await fetch(`${localBase}/api/v1/agents`);
      if (res.status !== 401) throw new Error(`Expected 401 without token, got ${res.status}`);
      return "401 Unauthorized (fail-closed verified)";
    })
  );

  results.push(
    await check("Loopback /local/diagnostics & Hermes Gateway", async () => {
      const res = await fetch(`${diagBase}/local/diagnostics`, {
        headers: diagToken ? { Authorization: `Bearer ${diagToken}` } : {},
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (!body.hermes?.gatewayReachable) {
        throw new Error("Hermes gateway unreachable on 127.0.0.1:8642");
      }
      return `Hermes ${body.hermes.hermesVersion}, ${body.discoveredAgentsCount?.value ?? 0} agents, tunnel=${body.tunnel?.provider} (${body.tunnel?.connected ? "connected" : "local"})`;
    })
  );

  const passed = results.filter(Boolean).length;
  console.log(`\nLive verification: ${passed}/${results.length} checks passed.`);
  process.exit(passed === results.length ? 0 : 1);
}

main();
