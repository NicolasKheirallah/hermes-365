import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

/**
 * Smoke test for the thin Python bridge plugin: registers against a fake
 * PluginContext, fires kanban/approval hooks, and asserts the loopback
 * callback payloads (auth header, dedupe, idle-tick suppression). Skipped
 * when python3 is unavailable. This is a mocked-ctx test, not a live
 * Hermes plugin-host run (the real loader is covered manually via
 * `hermes plugins validate|doctor`).
 */

const pythonProbe = spawnSync("python3", ["--version"], { encoding: "utf8" });
const hasPython = pythonProbe.status === 0;

const SCRIPT = `
import importlib.util, json, os, threading
from http.server import BaseHTTPRequestHandler, HTTPServer

received = []
class H(BaseHTTPRequestHandler):
    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(n).decode()
        received.append({"auth": self.headers.get("Authorization"), "path": self.path, "body": json.loads(body)})
        self.send_response(202); self.end_headers(); self.wfile.write(b'{"ok":true}')
    def log_message(self, *a): pass

srv = HTTPServer(("127.0.0.1", 0), H)
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
os.environ["HERMES365_CALLBACK_URL"] = f"http://127.0.0.1:{port}/local/hermes-events"
os.environ["HERMES365_LOCAL_DIAG_TOKEN"] = "test-token-123"

spec = importlib.util.spec_from_file_location("h365plugin", os.environ["H365_PLUGIN_PATH"])
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)

class State:
    def __init__(self): self.d = {}
    def get(self, k, default=None): return self.d.get(k, default)
    def set(self, k, v): self.d[k] = v

class Ctx:
    profile_name = "chief-of-staff"
    def __init__(self): self.hooks = {}; self.commands = {}; self.cli = []; self.state = State()
    def register_hook(self, name, cb): self.hooks[name] = cb
    def register_command(self, name, handler, **kw): self.commands[name] = handler
    def register_cli_command(self, name, help_text, setup_fn, handler_fn=None, **kw): self.cli.append(name)
    def get_config(self, k, default=None): return default

ctx = Ctx()
mod.register(ctx)
out = {"hooks": sorted(ctx.hooks.keys()), "commands": sorted(ctx.commands.keys()), "cli": ctx.cli}
ctx.hooks["kanban_task_completed"](task_id="t_1", board="default", assignee="bot", run_id=3, summary="done thing")
ctx.hooks["kanban_task_completed"](task_id="t_1", board="default")
ctx.hooks["on_kanban_dispatch_tick"](board="default", outcome="idle")
ctx.hooks["on_kanban_dispatch_tick"](board="default", outcome="ok")
ctx.hooks["pre_approval_request"](command="rm -rf /", description="dangerous rm", pattern_key="rm", session_key="s", surface="gateway")
out["slash"] = ctx.commands["hermes365"]("status")
srv.shutdown()
out["received"] = received
print("H365_RESULT:" + json.dumps(out))
`;

describe("hermes365 plugin (fake-ctx smoke)", () => {
  let dir: string | null = null;
  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it.runIf(hasPython)("registers hooks/commands and posts deduped callback events", () => {
    dir = mkdtempSync(join(tmpdir(), "h365-plugin-"));
    const scriptPath = join(dir, "smoke.py");
    writeFileSync(scriptPath, SCRIPT, "utf8");
    const pluginPath = join(process.cwd(), "plugins", "hermes365", "__init__.py");
    const stdout = execFileSync("python3", [scriptPath], {
      encoding: "utf8",
      timeout: 30_000,
      env: { ...process.env, H365_PLUGIN_PATH: pluginPath },
    });
    const line = stdout.split("\n").find((l) => l.startsWith("H365_RESULT:"));
    expect(line).toBeDefined();
    const result = JSON.parse((line as string).slice("H365_RESULT:".length)) as {
      hooks: string[];
      commands: string[];
      cli: string[];
      slash: string;
      received: Array<{ auth: string; path: string; body: Record<string, unknown> }>;
    };
    expect(result.hooks).toContain("kanban_task_completed");
    expect(result.hooks).toContain("on_kanban_dispatch_tick");
    expect(result.hooks).toContain("pre_approval_request");
    expect(result.commands).toEqual(["hermes365"]);
    expect(result.cli).toEqual(["hermes365"]);
    expect(result.slash).toContain("diag_token=set");
    // Deduped repeat + idle tick suppressed: exactly 3 posts.
    expect(result.received).toHaveLength(3);
    expect(result.received[0]).toMatchObject({
      auth: "Bearer test-token-123",
      path: "/local/hermes-events",
      body: { kind: "kanban_task_completed", taskId: "t_1", boardSlug: "default", summary: "done thing" },
    });
    expect(result.received[1]?.body).toMatchObject({ kind: "kanban_dispatch_tick", summary: "Dispatch tick: ok" });
    // Approval hook forwards an existence signal only — never the raw
    // command/description from hook kwargs.
    expect(result.received[2]?.body).toMatchObject({ kind: "approval_requested", summary: "Approval requested" });
    expect(JSON.stringify(result.received)).not.toContain("dangerous rm");
  });
});
