import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
// Pure helpers behind the interactive wizard (scripts/setup.mjs);
// types come from scripts/deploy/lib.d.mts.
import * as lib from "../scripts/deploy/lib.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const SETUP_MJS = join(REPO_ROOT, "scripts", "setup.mjs");

const {
  parseEnvText,
  upsertEnvText,
  isPlaceholderValue,
  isRealGuid,
  maskSecret,
  xmlEscape,
  renderLaunchdPlist,
  deriveTailscaleDomain,
  funnelStatusShowsPort,
  pickDefaultChiefOfStaff,
  buildEntraPatchBodies,
  validateWizardConfig,
  versionAtLeast,
  buildUninstallPlan,
  shouldColorize,
  paint,
} = lib;

describe("deploy lib: .env parsing and upserting", () => {
  it("parses keys, strips quotes, last occurrence wins, ignores comments", () => {
    const map = parseEnvText('# comment\nA=1\nB="two words"\nA=3\nNOT_AN_ASSIGNMENT\n\nC=\n');
    expect(map.get("A")).toBe("3");
    expect(map.get("B")).toBe("two words");
    expect(map.get("C")).toBe("");
    expect(map.has("NOT_AN_ASSIGNMENT")).toBe(false);
  });

  it("upserts in place preserving comments and order, drops duplicates", () => {
    const before = "# header\nKEY=old\nOTHER=keep\nKEY=dupe\n# footer\n";
    const after = upsertEnvText(before, "KEY", "new");
    expect(after).toBe("# header\nKEY=new\nOTHER=keep\n# footer\n");
  });

  it("appends missing keys with a trailing newline", () => {
    expect(upsertEnvText("A=1\n", "B", "2")).toBe("A=1\nB=2\n");
    expect(upsertEnvText("", "B", "2")).toBe("B=2\n");
  });

  it("preserves unrelated Hermes keys byte-for-byte", () => {
    const hermesEnv = "API_SERVER_KEY=old-key-long-enough\nSOME_SECRET=untouched-value\n";
    const out = upsertEnvText(hermesEnv, "API_SERVER_ENABLED", "true");
    expect(out).toContain("SOME_SECRET=untouched-value\n");
    expect(out).toContain("API_SERVER_ENABLED=true\n");
  });
});

describe("deploy lib: placeholder and GUID detection", () => {
  it("flags template placeholders", () => {
    expect(isPlaceholderValue("00000000-0000-0000-0000-000000000000")).toBe(true);
    expect(isPlaceholderValue("replace-with-strong-key-at-least-16-chars")).toBe(true);
    expect(isPlaceholderValue("/Users/your-username/.hermes")).toBe(true);
    expect(isPlaceholderValue("")).toBe(true);
    expect(isPlaceholderValue("d0a5fd70-f6b3-4951-a56c-c3c545040943")).toBe(false);
  });

  it("accepts only real GUIDs as real", () => {
    expect(isRealGuid("d0a5fd70-f6b3-4951-a56c-c3c545040943")).toBe(true);
    expect(isRealGuid("00000000-0000-0000-0000-000000000000")).toBe(false);
    expect(isRealGuid("not-a-guid")).toBe(false);
  });

  it("masks secrets to the last four characters", () => {
    expect(maskSecret("super-secret-value-1234")).toBe("••••1234");
    expect(maskSecret("abc")).toBe("••••");
    expect(maskSecret("")).toBe("(unset)");
  });
});

describe("deploy lib: launchd plist rendering", () => {
  const template = [
    "<plist><dict>",
    "<string>__NODE_PATH__</string>",
    "<string>--env-file=/ABSOLUTE/PATH/TO/hermes365/.env</string>",
    "<string>/ABSOLUTE/PATH/TO/hermes365/services/integration/dist/index.js</string>",
    "<string>/Users/REPLACE_WITH_USER/.hermes365/logs/out.log</string>",
    "</dict></plist>",
  ].join("\n");

  it("substitutes node, repo, and home with XML escaping", () => {
    const rendered = renderLaunchdPlist(template, {
      nodePath: "/opt/home brew/node",
      repoRoot: "/Users/a&b/hermes-365",
      homeDir: "/Users/a&b",
    });
    expect(rendered).toContain("<string>/opt/home brew/node</string>");
    expect(rendered).toContain("--env-file=/Users/a&amp;b/hermes-365/.env");
    expect(rendered).toContain("/Users/a&amp;b/hermes-365/services/integration/dist/index.js");
    expect(rendered).toContain("/Users/a&amp;b/.hermes365/logs/out.log");
    expect(rendered).not.toContain("__NODE_PATH__");
    expect(rendered).not.toContain("REPLACE_WITH_USER");
  });

  it("fails closed when a placeholder survives rendering", () => {
    expect(() =>
      renderLaunchdPlist(template, {
        nodePath: "/usr/local/bin/node",
        repoRoot: "/ABSOLUTE/PATH/TO/hermes365",
        homeDir: "/Users/x",
      }),
    ).toThrow(/unexpanded placeholder/);
  });

  it("escapes XML metacharacters", () => {
    expect(xmlEscape(`a<b>&"'`)).toBe("a&lt;b&gt;&amp;&quot;&apos;");
  });
});

describe("deploy lib: Tailscale detection", () => {
  it("derives the domain from tailscale status --json (trailing dot stripped)", () => {
    expect(deriveTailscaleDomain({ Self: { DNSName: "Mac.tail3c9936.ts.net." } })).toBe("mac.tail3c9936.ts.net");
    expect(deriveTailscaleDomain({ Self: {} })).toBeNull();
    expect(deriveTailscaleDomain({})).toBeNull();
    expect(deriveTailscaleDomain(null)).toBeNull();
  });

  it("recognizes an active funnel for our port only", () => {
    const on =
      "# Funnel on:\n# - https://mac.tail.net\n\nhttps://mac.tail.net (Funnel on)\n|-- / proxy http://127.0.0.1:3978\n";
    expect(funnelStatusShowsPort(on, 3978)).toBe(true);
    expect(funnelStatusShowsPort(on, 8642)).toBe(false);
    expect(funnelStatusShowsPort("no funnel", 3978)).toBe(false);
  });
});

describe("deploy lib: Entra patch parity with docs/SETUP.md", () => {
  it("builds the two documented Graph PATCH bodies in order", () => {
    const appId = "11111111-2222-3333-4444-555555555555";
    const [patch1, patch2] = buildEntraPatchBodies({ domain: "mac.tail.net", appId }) as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(patch1.identifierUris).toEqual([`api://mac.tail.net/${appId}`]);
    const spa = patch1.spa as { redirectUris: string[] };
    expect(spa.redirectUris).toEqual([
      "https://mac.tail.net/app/",
      "http://localhost:5173/app/",
      "http://127.0.0.1:3978/app/",
      "http://localhost:3978/app/",
      "brk-multihub://mac.tail.net",
    ]);
    const api = patch1.api as { oauth2PermissionScopes: Array<{ id: string; value: string }> };
    expect(api.oauth2PermissionScopes[0]?.id).toBe("a1e7c9b0-54d2-4f88-9c31-7f4e2a1b6d01");
    expect(api.oauth2PermissionScopes[0]?.value).toBe("access_as_user");
    const api2 = patch2.api as { preAuthorizedApplications: Array<{ appId: string }> };
    expect(api2.preAuthorizedApplications.map((p) => p.appId)).toEqual([
      "1fec8e78-bce4-4aaf-ab1b-5451cc387264",
      "5e3ce6c0-2b1f-4285-8d4b-75ee78787346",
      "4765445b-32c6-49b0-83e6-1d93765276ca",
    ]);
  });

  it("picks chief-of-staff when present, else the first profile", () => {
    expect(pickDefaultChiefOfStaff(["worker", "chief-of-staff"])).toBe("chief-of-staff");
    expect(pickDefaultChiefOfStaff(["zeta", "alpha"])).toBe("alpha");
    expect(pickDefaultChiefOfStaff([])).toBeNull();
  });
});

describe("deploy lib: config validation", () => {
  const validFull = new Map([
    ["HERMES_API_SERVER_KEY", "x".repeat(32)],
    ["ENTRA_TENANT_ID", "d0a5fd70-f6b3-4951-a56c-c3c545040943"],
    ["ENTRA_CLIENT_ID", "b2930576-c42e-4fb6-8e6b-dde9ee1d2e30"],
    ["ALLOWED_TENANT_ID", "d0a5fd70-f6b3-4951-a56c-c3c545040943"],
    ["ALLOWED_USER_OIDS", "2aba75b9-42dc-43c8-9523-9c6add6f9d5a"],
    ["BOT_APP_ID", "b2930576-c42e-4fb6-8e6b-dde9ee1d2e30"],
    ["BOT_APP_PASSWORD", "never-print-this-secret-value"],
    ["HERMES365_PUBLIC_BASE_URL", "https://mac.tail.net"],
    ["TUNNEL_PROVIDER", "tailscale"],
  ]);

  it("accepts a complete full-mode config", () => {
    const { problems } = validateWizardConfig(validFull);
    expect(problems).toEqual([]);
  });

  it("reports missing pieces by key name without leaking secret values", () => {
    const broken = new Map(validFull);
    broken.delete("BOT_APP_PASSWORD");
    broken.set("ENTRA_CLIENT_ID", "00000000-0000-0000-0000-000000000000");
    const { problems } = validateWizardConfig(broken);
    expect(problems.join(" ")).toContain("BOT_APP_PASSWORD");
    expect(problems.join(" ")).toContain("ENTRA_CLIENT_ID");
    expect(problems.join(" ")).not.toContain("never-print-this-secret-value");
  });

  it("downgrades placeholder Entra GUIDs to warnings in loopback mode", () => {
    const loopback = new Map([
      ["HERMES_API_SERVER_KEY", "x".repeat(32)],
      ["ENTRA_TENANT_ID", "00000000-0000-0000-0000-000000000000"],
      ["ENTRA_CLIENT_ID", "00000000-0000-0000-0000-000000000000"],
      ["ALLOWED_TENANT_ID", "00000000-0000-0000-0000-000000000000"],
      ["ALLOWED_USER_OIDS", "00000000-0000-0000-0000-000000000000"],
      ["TUNNEL_PROVIDER", "none"],
    ]);
    const { problems, warnings } = validateWizardConfig(loopback, { loopback: true });
    expect(problems).toEqual([]);
    expect(warnings.length).toBeGreaterThanOrEqual(4);
  });

  it("compares dotted versions", () => {
    expect(versionAtLeast("22.23.2", "22.13.0")).toBe(true);
    expect(versionAtLeast("22.9.0", "22.13.0")).toBe(false);
    expect(versionAtLeast("0.23.1", "0.23.1")).toBe(true);
    expect(versionAtLeast("10.34.10", "10")).toBe(true);
  });
});

describe("deploy lib: TTY colour gating", () => {
  it("colours only on a TTY without NO_COLOR/dumb TERM", () => {
    expect(shouldColorize({ isTTY: true, env: { TERM: "xterm-256color" } })).toBe(true);
    expect(shouldColorize({ isTTY: true, env: { TERM: "dumb" } })).toBe(false);
    expect(shouldColorize({ isTTY: true, env: { TERM: "xterm", NO_COLOR: "1" } })).toBe(false);
    expect(shouldColorize({ isTTY: false, env: { TERM: "xterm" } })).toBe(false);
  });

  it("FORCE_COLOR overrides the TTY check unless 0", () => {
    expect(shouldColorize({ isTTY: false, env: { FORCE_COLOR: "1" } })).toBe(true);
    expect(shouldColorize({ isTTY: false, env: { FORCE_COLOR: "0" } })).toBe(false);
    expect(shouldColorize({ isTTY: true, env: { FORCE_COLOR: "0", TERM: "xterm" } })).toBe(true);
  });

  it("paint wraps enabled kinds and is identity otherwise", () => {
    expect(paint("ok", "ok", true)).toBe("\x1b[32mok\x1b[0m");
    expect(paint("ok", "ok", false)).toBe("ok");
    expect(paint("ok", "nope" as never, true)).toBe("ok");
  });
});

describe("setup wizard: --public-domain / --tunnel-provider flags", () => {
  it("dry-run tunnel stage uses the supplied domain", () => {
    const tmp = mkdtempSync(join(tmpdir(), "h365-domain-flag-"));
    const res = spawnSync(
      process.execPath,
      [
        SETUP_MJS,
        "--dry-run",
        "--mode",
        "full",
        "--only",
        "tunnel",
        "--public-domain",
        "custom.example.ts.net",
        "--home",
        tmp,
        "--env-path",
        join(tmp, "repo.env"),
      ],
      { encoding: "utf8", timeout: 60000, cwd: REPO_ROOT },
    );
    expect(res.status, res.stdout + res.stderr).toBe(0);
    expect(res.stdout).toContain("custom.example.ts.net");
  }, 70000);

  it("rejects an invalid --tunnel-provider with exit 2", () => {
    const res = spawnSync(process.execPath, [SETUP_MJS, "--tunnel-provider", "bogus"], {
      encoding: "utf8",
      timeout: 30000,
      cwd: REPO_ROOT,
    });
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("Invalid --tunnel-provider");
  }, 40000);
});

describe("setup wizard: --dry-run is mutation-free and exits 0", () => {
  it("prints the 8-stage plan without needing az/tailscale/hermes", () => {
    const res = spawnSync(process.execPath, [SETUP_MJS, "--dry-run"], {
      encoding: "utf8",
      timeout: 120000,
      cwd: REPO_ROOT,
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("Stage 1/8");
    expect(res.stdout).toContain("Stage 8/8");
    expect(res.stdout).toContain("DRY-RUN");
  }, 130000);
});

describe("setup wizard: loopback end-to-end in a temp home", () => {
  it("generates .env, syncs the Hermes key to profiles, and is idempotent", () => {
    const tmp = mkdtempSync(join(tmpdir(), "h365-setup-test-"));
    const hermesHome = join(tmp, ".hermes");
    mkdirSync(join(hermesHome, "profiles", "chief-of-staff"), { recursive: true });
    mkdirSync(join(hermesHome, "profiles", "worker-x"), { recursive: true });
    writeFileSync(join(hermesHome, ".env"), "UNRELATED=keep-me\n");
    writeFileSync(join(hermesHome, "profiles", "chief-of-staff", ".env"), "OTHER_PROFILE_KEY=keep-me-too\n");

    const envPath = join(tmp, "repo.env");
    const run = () =>
      spawnSync(
        process.execPath,
        [
          SETUP_MJS,
          "--yes",
          "--mode",
          "loopback",
          "--home",
          tmp,
          "--env-path",
          envPath,
          "--skip",
          "tools,build,verify",
        ],
        {
          encoding: "utf8",
          timeout: 60000,
          cwd: REPO_ROOT,
          env: { ...process.env, HERMES365_SETUP_NO_GATEWAY_RESTART: "1" },
        },
      );

    const first = run();
    expect(first.status, first.stdout + first.stderr).toBe(0);
    expect(existsSync(envPath)).toBe(true);
    const repoEnv = parseEnvText(readFileSync(envPath, "utf8"));
    expect(repoEnv.get("TUNNEL_PROVIDER")).toBe("none");
    expect(repoEnv.get("HERMES365_PUBLIC_BASE_URL")).toBe("http://127.0.0.1:3978");
    const key = repoEnv.get("HERMES_API_SERVER_KEY") ?? "";
    expect(key.length).toBeGreaterThanOrEqual(16);
    // Secrets never printed in full to stdout.
    expect(first.stdout).not.toContain(key);

    const mainHermes = parseEnvText(readFileSync(join(hermesHome, ".env"), "utf8"));
    expect(mainHermes.get("UNRELATED")).toBe("keep-me");
    expect(mainHermes.get("API_SERVER_ENABLED")).toBe("true");
    expect(mainHermes.get("API_SERVER_HOST")).toBe("127.0.0.1");
    expect(mainHermes.get("API_SERVER_KEY")).toBe(key);

    const chief = parseEnvText(readFileSync(join(hermesHome, "profiles", "chief-of-staff", ".env"), "utf8"));
    expect(chief.get("OTHER_PROFILE_KEY")).toBe("keep-me-too");
    expect(chief.get("API_SERVER_KEY")).toBe(key);
    const worker = parseEnvText(readFileSync(join(hermesHome, "profiles", "worker-x", ".env"), "utf8"));
    expect(worker.get("API_SERVER_KEY")).toBe(key);

    const second = run();
    expect(second.status, second.stdout + second.stderr).toBe(0);
    const repoEnv2 = parseEnvText(readFileSync(envPath, "utf8"));
    expect(repoEnv2.get("HERMES_API_SERVER_KEY")).toBe(key);
    expect(second.stdout).toContain("0 file(s) updated");
  }, 70000);
});

describe("deploy lib: uninstall plan", () => {
  it("stops the OS service, offers funnel-off, and keeps data by default", () => {
    const mac = buildUninstallPlan({ platform: "darwin", homeDir: "/Users/x" });
    expect(mac.map((s: { kind: string }) => s.kind)).toContain("launchd-bootout");
    expect(mac.map((s: { kind: string }) => s.kind)).toContain("keep-data");
    expect(mac.map((s: { kind: string }) => s.kind)).toContain("keep-hermes");
    const win = buildUninstallPlan({ platform: "win32", homeDir: "C:\\Users\\x" });
    expect(win.map((s: { kind: string }) => s.kind)).toContain("windows-task-remove");
    const linux = buildUninstallPlan({ platform: "linux", homeDir: "/home/x" });
    expect(linux.map((s: { kind: string }) => s.kind)).toContain("systemd-disable");
  });

  it("only deletes the data dir when purgeData is set", () => {
    const purge = buildUninstallPlan({ platform: "darwin", homeDir: "/Users/x", purgeData: true });
    const remove = purge.find((s: { kind: string }) => s.kind === "remove-data");
    expect(remove?.path).toBe("/Users/x/.hermes365");
    expect(purge.map((s: { kind: string }) => s.kind)).not.toContain("keep-data");
  });
});

describe("setup wizard: uninstall dry-run changes nothing", () => {
  it("prints the plan and leaves files in place", () => {
    const tmp = mkdtempSync(join(tmpdir(), "h365-uninstall-test-"));
    const plistDir = join(tmp, "Library", "LaunchAgents");
    mkdirSync(plistDir, { recursive: true });
    const sentinel = join(plistDir, "com.hermes365.integration.plist");
    writeFileSync(sentinel, "<plist/>");
    const res = spawnSync(
      process.execPath,
      [SETUP_MJS, "--uninstall", "--dry-run", "--home", tmp, "--env-path", join(tmp, "repo.env")],
      { encoding: "utf8", timeout: 30000, cwd: REPO_ROOT },
    );
    expect(res.status, res.stdout + res.stderr).toBe(0);
    expect(res.stdout).toContain("[dry-run] would:");
    expect(res.stdout).toContain("Keep data directory");
    expect(existsSync(sentinel)).toBe(true);
  }, 40000);
});

// ── Fake az/tailscale shims: execute the real wizard orchestration ──────

const FAKE_TENANT = "11111111-1111-4111-8111-111111111111";
const FAKE_OID = "22222222-2222-4222-8222-222222222222";
const FAKE_APP_ID = "33333333-3333-4333-8333-333333333333";
const FAKE_OBJ_ID = "44444444-4444-4444-8444-444444444444";
const FAKE_SECRET = "fake-bot-secret-do-not-print-9876";
const FAKE_DOMAIN = "fresh-machine.tail1234.ts.net";

const FAKE_AZ = `#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const joined = args.join(" ");
const statePath = process.env.FAKE_STATE;
let st = {};
try { st = JSON.parse(readFileSync(statePath, "utf8")); } catch { st = {}; }
st.apps = st.apps || []; st.patches = st.patches || [];
const save = () => writeFileSync(statePath, JSON.stringify(st));
const outOpt = args.includes("-o") ? args[args.indexOf("-o") + 1] : "";
const isJson = outOpt === "json";
function done(obj, text) { console.log(isJson ? JSON.stringify(obj) : (text ?? "")); save(); process.exit(0); }
function fail(msg) { console.error(msg); process.exit(1); }
if (joined.startsWith("version")) done({ "azure-cli": "2.90.0" }, "2.90.0");
if (joined.startsWith("account show")) done({ tenantId: "${FAKE_TENANT}", name: "FakeSub" });
if (joined.includes("signed-in-user")) done(null, "${FAKE_OID}");
if (joined.startsWith("ad app list")) done(st.apps);
if (joined.startsWith("ad app create")) { const app = { id: "${FAKE_OBJ_ID}", appId: "${FAKE_APP_ID}" }; st.apps.push(app); st.appCreates = (st.appCreates || 0) + 1; done(app, "${FAKE_APP_ID}"); }
if (joined.startsWith("ad app show")) done({ id: "${FAKE_OBJ_ID}", appId: "${FAKE_APP_ID}" }, "${FAKE_OBJ_ID}");
if (joined.startsWith("ad sp create")) done({});
if (joined.startsWith("group show")) { if (st.group) done({ name: "rg-hermes365" }); fail("group not found"); }
if (joined.startsWith("group create")) { st.group = true; done({ name: "rg-hermes365" }, "rg-hermes365"); }
if (joined.startsWith("rest ")) { const bi = args.indexOf("--body"); st.patches.push(JSON.parse(args[bi + 1] || "{}")); done({}); }
if (joined.startsWith("bot show")) { if (st.bot) done({ name: "hermes365-bot" }); fail("bot not found"); }
if (joined.startsWith("bot create")) { st.bot = true; st.botEndpoint = args[args.indexOf("--endpoint") + 1]; st.botCreates = (st.botCreates || 0) + 1; done({}); }
if (joined.startsWith("bot msteams")) { st.teamsChannel = true; done({}); }
if (joined.startsWith("bot update")) { st.botEndpoint = args[args.indexOf("--endpoint") + 1]; done({ name: "hermes365-bot" }, "hermes365-bot"); }
if (joined.includes("credential reset")) { st.secretResets = (st.secretResets || 0) + 1; done({ password: "${FAKE_SECRET}" }, "${FAKE_SECRET}"); }
if (joined.includes("permission add")) { st.perms = (st.perms || 0) + 1; done({}); }
if (joined.includes("admin-consent")) { st.consent = true; done({}); }
done({});
`;

const FAKE_TAILSCALE = `#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const joined = args.join(" ");
const statePath = process.env.FAKE_STATE;
let st = {};
try { st = JSON.parse(readFileSync(statePath, "utf8")); } catch { st = {}; }
const save = () => writeFileSync(statePath, JSON.stringify(st));
if (joined.startsWith("version")) { console.log("1.90.0"); process.exit(0); }
if (joined.startsWith("status")) {
  if (args.includes("--json")) {
    console.log(JSON.stringify(process.env.FAKE_TS_NO_DNS ? { Self: {} } : { Self: { DNSName: "${FAKE_DOMAIN}." } }));
  } else {
    console.log("100.0.0.1  fresh-machine  user@  macOS");
  }
  process.exit(0);
}
if (joined.startsWith("funnel status")) {
  if (st.funnel) { console.log("# Funnel on:\\nhttps://${FAKE_DOMAIN} (Funnel on)\\n|-- / proxy http://127.0.0.1:3978"); process.exit(0); }
  console.error("funnel not enabled"); process.exit(1);
}
if (joined.startsWith("funnel --bg")) { st.funnel = true; st.funnelPort = args[args.indexOf("--bg") + 1]; save(); console.log("ok"); process.exit(0); }
if (joined.includes("funnel") && joined.includes("off")) { st.funnel = false; save(); process.exit(0); }
process.exit(0);
`;

function writeShim(dir: string, name: string, code: string): string {
  const p = join(dir, name);
  writeFileSync(p, code);
  chmodSync(p, 0o755);
  return p;
}

describe.skipIf(process.platform === "win32")("setup wizard: full mode against fake az/tailscale", () => {
  it("provisions Entra+Bot end-to-end, captures the secret privately, and is idempotent", () => {
    const tmp = mkdtempSync(join(tmpdir(), "h365-full-test-"));
    const bin = join(tmp, "bin");
    mkdirSync(join(bin), { recursive: true });
    mkdirSync(join(tmp, ".hermes", "profiles", "chief-of-staff"), { recursive: true });
    writeShim(bin, "az", FAKE_AZ);
    writeShim(bin, "tailscale", FAKE_TAILSCALE);
    const statePath = join(tmp, "fake-state.json");
    writeFileSync(statePath, "{}");
    const envPath = join(tmp, "repo.env");

    const run = (extra: Record<string, string> = {}) =>
      spawnSync(
        process.execPath,
        [SETUP_MJS, "--yes", "--mode", "full", "--home", tmp, "--env-path", envPath, "--skip", "tools,build,verify"],
        {
          encoding: "utf8",
          timeout: 90000,
          cwd: REPO_ROOT,
          env: {
            ...process.env,
            PATH: `${bin}:${process.env.PATH ?? ""}`,
            FAKE_STATE: statePath,
            HERMES365_SETUP_NO_GATEWAY_RESTART: "1",
            ...extra,
          },
        },
      );

    const first = run();
    expect(first.status, first.stdout + first.stderr).toBe(0);
    expect(first.stdout).not.toContain(FAKE_SECRET);

    const st1 = JSON.parse(readFileSync(statePath, "utf8")) as Record<string, unknown>;
    expect(st1.appCreates).toBe(1);
    expect(st1.botCreates).toBe(1);
    expect(st1.botEndpoint).toBe(`https://${FAKE_DOMAIN}/api/messages`);
    expect(st1.funnel).toBe(true);
    expect(st1.funnelPort).toBe("3978");
    expect(st1.consent).toBe(true);
    expect(st1.perms).toBe(5);
    const patches = st1.patches as Array<Record<string, unknown>>;
    expect(patches.length).toBe(2);
    expect(patches[0]?.identifierUris).toEqual([`api://${FAKE_DOMAIN}/${FAKE_APP_ID}`]);

    const envMap = parseEnvText(readFileSync(envPath, "utf8"));
    expect(envMap.get("ENTRA_CLIENT_ID")).toBe(FAKE_APP_ID);
    expect(envMap.get("BOT_APP_ID")).toBe(FAKE_APP_ID);
    expect(envMap.get("BOT_APP_PASSWORD")).toBe(FAKE_SECRET);
    expect(envMap.get("ENTRA_TENANT_ID")).toBe(FAKE_TENANT);
    expect(envMap.get("ALLOWED_USER_OIDS")).toContain(FAKE_OID);
    expect(envMap.get("HERMES365_PUBLIC_BASE_URL")).toBe(`https://${FAKE_DOMAIN}`);
    const hermesKey = envMap.get("HERMES_API_SERVER_KEY") ?? "";
    expect(first.stdout).not.toContain(hermesKey);

    const second = run();
    expect(second.status, second.stdout + second.stderr).toBe(0);
    const st2 = JSON.parse(readFileSync(statePath, "utf8")) as Record<string, unknown>;
    expect(st2.appCreates).toBe(1);
    expect(st2.botCreates).toBe(1);
    expect(st2.secretResets).toBe(1);
  }, 120000);

  it("dry-run mutates nothing on disk (audit TEST-9)", () => {
    const tmp = mkdtempSync(join(tmpdir(), "h365-dryrun-test-"));
    const bin = join(tmp, "bin");
    mkdirSync(join(bin), { recursive: true });
    mkdirSync(join(tmp, ".hermes", "profiles", "chief-of-staff"), { recursive: true });
    writeShim(bin, "az", FAKE_AZ);
    writeShim(bin, "tailscale", FAKE_TAILSCALE);
    const statePath = join(tmp, "fake-state.json");
    writeFileSync(statePath, "{}");
    const envPath = join(tmp, "repo.env");
    writeFileSync(envPath, "EXISTING_KEY=keep-me\n");
    writeFileSync(join(tmp, ".hermes", ".env"), "API_SERVER_KEY=existing-hermes-key-1234567890\n");

    // Snapshot every wizard-owned file. The fake-az state file is excluded:
    // dry-run intentionally executes read-only probes (execCapture
    // readOnly), and the shim persists its state on any invocation — what
    // must not happen is any MUTATING az/tailscale call, asserted below via
    // the shim's counters.
    const snapshot = (): Record<string, string> => {
      const out: Record<string, string> = {};
      const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (full !== statePath) out[full.slice(tmp.length)] = readFileSync(full, "utf8");
        }
      };
      walk(tmp);
      return out;
    };
    const before = snapshot();

    const res = spawnSync(
      process.execPath,
      [SETUP_MJS, "--yes", "--mode", "full", "--dry-run", "--home", tmp, "--env-path", envPath],
      {
        encoding: "utf8",
        timeout: 90000,
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH ?? ""}`,
          FAKE_STATE: statePath,
          HERMES365_SETUP_NO_GATEWAY_RESTART: "1",
        },
      },
    );
    expect(res.status, res.stdout + res.stderr).toBe(0);
    expect(snapshot()).toEqual(before);
    const st = JSON.parse(readFileSync(statePath, "utf8")) as Record<string, unknown>;
    expect(st.appCreates).toBeUndefined();
    expect(st.botCreates).toBeUndefined();
    expect(st.secretResets).toBeUndefined();
    expect(st.funnel).toBeFalsy();
    expect(st.consent).toBeFalsy();
    expect(st.patches ?? []).toEqual([]);
  }, 120000);

  it("fails with a message naming the fix when no public domain can be detected", () => {
    const tmp = mkdtempSync(join(tmpdir(), "h365-nodomain-test-"));
    const bin = join(tmp, "bin");
    mkdirSync(bin, { recursive: true });
    writeShim(bin, "az", FAKE_AZ);
    writeShim(bin, "tailscale", FAKE_TAILSCALE);
    const statePath = join(tmp, "fake-state.json");
    writeFileSync(statePath, "{}");
    const res = spawnSync(
      process.execPath,
      [SETUP_MJS, "--yes", "--mode", "full", "--only", "tunnel", "--home", tmp, "--env-path", join(tmp, "repo.env")],
      {
        encoding: "utf8",
        timeout: 60000,
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH ?? ""}`,
          FAKE_STATE: statePath,
          FAKE_TS_NO_DNS: "1",
        },
      },
    );
    expect(res.status).not.toBe(0);
    expect(res.stdout + res.stderr).toContain("A public domain is required");
  }, 70000);
});

describe.skipIf(process.platform === "win32")("setup wizard: fresh-machine preflight (tools missing)", () => {
  it("reports each missing tool and continues with fix hints instead of dying", () => {
    const tmp = mkdtempSync(join(tmpdir(), "h365-fresh-test-"));
    const bin = join(tmp, "bin");
    mkdirSync(bin, { recursive: true });
    writeShim(bin, "pnpm", `#!${process.execPath}\nconsole.log('10.34.10');\n`);
    const res = spawnSync(process.execPath, [SETUP_MJS, "--yes", "--only", "tools"], {
      encoding: "utf8",
      timeout: 60000,
      cwd: REPO_ROOT,
      env: { ...process.env, PATH: bin },
    });
    expect(res.status, res.stdout + res.stderr).toBe(0);
    expect(res.stdout).toContain("Hermes Agent");
    expect(res.stdout).toContain("missing");
    expect(res.stdout).toContain("Azure CLI (az)");
    expect(res.stdout).toContain("pnpm");
  }, 70000);
});
