#!/usr/bin/env node
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

if (existsSync(resolve(".env"))) {
  for (const line of readFileSync(resolve(".env"), "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const gatewayUrl = (process.env.HERMES_GATEWAY_URL || "http://127.0.0.1:8642").replace(/\/+$/, "");
const apiKey = process.env.HERMES_API_SERVER_KEY || "";
const chief = process.env.HERMES_DEFAULT_CHIEF_OF_STAFF || "chief-of-staff";

if (!apiKey || apiKey.length < 16) {
  console.error("Error: HERMES_API_SERVER_KEY in .env is missing or shorter than 16 characters.");
  process.exit(1);
}

try {
  const res = await fetch(`${gatewayUrl}/p/${encodeURIComponent(chief)}/health`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(5_000),
  });
  if (res.ok) {
    console.log(`SUCCESS: Local Hermes gateway reachable at ${gatewayUrl} (HTTP ${res.status}).`);
    console.log(await res.text());
    process.exit(0);
  }
  console.error(`Hermes gateway responded HTTP ${res.status}. Verify API_SERVER_KEY matches ~/.hermes/.env.`);
  process.exit(1);
} catch (err) {
  console.error(`Hermes gateway unreachable at ${gatewayUrl}: ${err instanceof Error ? err.message : String(err)}`);
  console.error("Ensure ~/.hermes/.env has API_SERVER_ENABLED=true, API_SERVER_HOST=127.0.0.1, API_SERVER_PORT=8642, and matching API_SERVER_KEY, then run 'hermes gateway restart'.");
  process.exit(1);
}
