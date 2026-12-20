import type { CommandRunner } from "./hermes-cli-bridge.js";
import { assertSafeSlug } from "./guards.js";

/**
 * Gateway administration cluster extracted from HermesCliBridge: skill
 * installation, global pause/resume, and per-profile model configuration.
 * Constructed with the shared runner + binPath; the public HermesCliBridge
 * API delegates here so callers and fake-runner test injection stay unchanged.
 */
export class HermesGatewayAdminBridge {
  constructor(
    private readonly binPath: string,
    private readonly runner: CommandRunner,
  ) {}

  /**
   * Installs a Hermes skill by registry identifier or SKILL.md URL.
   * Never passes --force: skills blocked by Hermes' scan verdict stay blocked.
   */
  async installSkill(params: { identifier: string; category?: string; name?: string }): Promise<{ stdout: string }> {
    const id = params.identifier.trim();
    const isUrl = /^https:\/\/\S+$/.test(id);
    const isSlug = /^[A-Za-z0-9][A-Za-z0-9._\-/]*$/.test(id);
    if ((!isUrl && !isSlug) || id.startsWith("-") || /[\s\\'"]/.test(id)) {
      throw new Error("Invalid skill identifier");
    }
    const args = ["skills", "install", "--yes"];
    if (params.category) {
      assertSafeSlug(params.category);
      args.push("--category", params.category);
    }
    if (params.name) args.push(`--name=${params.name.slice(0, 200)}`);
    args.push(id);
    return this.runner(this.binPath, args, { timeoutMs: 120_000 });
  }

  async pauseHermes(): Promise<{ stdout: string }> {
    const { stdout } = await this.runner(this.binPath, ["pause"]);
    return { stdout };
  }

  async resumeHermes(): Promise<{ stdout: string }> {
    const { stdout } = await this.runner(this.binPath, ["resume"]);
    return { stdout };
  }

  /** Restarts the local Hermes gateway daemon (`hermes gateway restart`). */
  async restartGateway(): Promise<{ stdout: string }> {
    const { stdout } = await this.runner(this.binPath, ["gateway", "restart"], { timeoutMs: 30_000 });
    return { stdout };
  }

  /** Scheduler liveness (`hermes cron status`) — human-readable stdout. */
  async cronStatus(): Promise<{ stdout: string }> {
    const { stdout } = await this.runner(this.binPath, ["cron", "status"]);
    return { stdout };
  }

  /** Durable execution attempts (`hermes cron runs [jobId] --limit N`). */
  async cronRuns(params?: { jobId?: string; limit?: number }): Promise<{ stdout: string }> {
    const args = ["cron", "runs"];
    if (params?.jobId) {
      assertSafeSlug(params.jobId);
      args.push(params.jobId);
    }
    const limit = params?.limit ? Math.min(500, Math.max(1, Math.trunc(params.limit))) : 50;
    args.push("--limit", String(limit));
    const { stdout } = await this.runner(this.binPath, args);
    return { stdout };
  }

  /** Failure incidents (`hermes cron incidents list [--state S]`). */
  async cronIncidents(state?: string): Promise<{ stdout: string }> {
    const args = ["cron", "incidents", "list"];
    if (state) {
      if (!["detected", "alerted", "resolved", "closed"].includes(state)) {
        throw new Error(`Invalid cron incident state: ${state}`);
      }
      args.push("--state", state);
    }
    const { stdout } = await this.runner(this.binPath, args);
    return { stdout };
  }

  /** Cron health check (`hermes cron doctor`); exit 1 means findings exist, not failure. */
  async cronDoctor(): Promise<{ stdout: string; exitCode: number }> {
    return this.runTolerant(["cron", "doctor"], { timeoutMs: 120_000, allowedExitCodes: [0, 1], requireStdout: true });
  }

  /**
   * Runs a read-only CLI whose non-zero exit is a meaningful verdict, not a
   * failure (`hermes approvals test` exits 0/2/3; `hermes usage` exits 1
   * when uncredentialed; `gateway ensure` uses distinct readiness codes).
   * The promisified execFile error carries stdout + exit code.
   */
  private async runTolerant(
    args: string[],
    opts?: { timeoutMs?: number; allowedExitCodes?: number[]; requireStdout?: boolean },
  ): Promise<{ stdout: string; exitCode: number }> {
    try {
      const { stdout } = await this.runner(this.binPath, args, opts);
      if (opts?.requireStdout && !stdout.trim()) {
        throw new Error(`hermes ${args.join(" ")} exited 0 with empty output`);
      }
      return { stdout, exitCode: 0 };
    } catch (err) {
      const e = err as { stdout?: unknown; code?: unknown };
      if (typeof e.stdout === "string") {
        const code = typeof e.code === "number" ? e.code : 1;
        const allowed = opts?.allowedExitCodes === undefined || opts.allowedExitCodes.includes(code);
        const hasStdout = !opts?.requireStdout || e.stdout.trim().length > 0;
        if (allowed && hasStdout) return { stdout: e.stdout, exitCode: code };
      }
      throw err;
    }
  }

  /** `hermes cron list [--all]` — CLI listing (HTTP jobs API is authoritative for CRUD). */
  async cronList(params?: { all?: boolean }): Promise<{ stdout: string }> {
    const args = ["cron", "list"];
    if (params?.all) args.push("--all");
    const { stdout } = await this.runner(this.binPath, args);
    return { stdout };
  }

  /** `hermes cron cancel <jobId> [--reason=…]` — stops the live run only. */
  async cronCancel(jobId: string, opts?: { reason?: string }): Promise<{ stdout: string }> {
    assertSafeSlug(jobId);
    const args = ["cron", "cancel", jobId];
    if (opts?.reason) args.push(`--reason=${opts.reason.slice(0, 500)}`);
    const { stdout } = await this.runner(this.binPath, args);
    return { stdout };
  }

  /** `hermes cron incidents ack <incidentId>` acknowledges one incident (parser verb is required). */
  async cronAcknowledgeIncident(incidentId: string): Promise<{ stdout: string }> {
    assertSafeSlug(incidentId);
    const { stdout } = await this.runner(this.binPath, ["cron", "incidents", "ack", incidentId]);
    return { stdout };
  }

  /** `hermes cron notepad <jobId> <action> [key] [value]` — durable per-job KV. */
  async cronNotepad(params: {
    jobId: string;
    action: "get" | "set" | "delete" | "list";
    key?: string;
    value?: string;
  }): Promise<{ stdout: string }> {
    assertSafeSlug(params.jobId);
    if (params.action !== "list" && !params.key) {
      throw new Error(`cron notepad ${params.action} requires a key`);
    }
    if (params.action === "set" && params.value === undefined) {
      throw new Error("cron notepad set requires a value");
    }
    const args = ["cron", "notepad", params.jobId, params.action];
    if (params.key) args.push(params.key);
    if (params.action === "set") args.push(params.value ?? "");
    const { stdout } = await this.runner(this.binPath, args);
    return { stdout };
  }

  /** Provider quota windows (`hermes usage --json`); exit 1 = uncredentialed, stdout may still parse. */
  async usageQuota(params?: { provider?: string }): Promise<{ stdout: string; exitCode: number }> {
    if (params?.provider && !/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(params.provider)) {
      throw new Error("Unsafe provider identifier rejected");
    }
    const args = ["usage", "--json"];
    if (params?.provider) args.push("--provider", params.provider);
    return this.runTolerant(args, { timeoutMs: 60_000, allowedExitCodes: [0, 1] });
  }

  /** Session-history analytics (`hermes insights`); human-readable stdout. */
  async insights(params?: { days?: number; source?: string }): Promise<{ stdout: string }> {
    const args = ["insights"];
    if (params?.days !== undefined) args.push("--days", String(Math.min(3650, Math.max(1, Math.trunc(params.days)))));
    if (params?.source) {
      if (!/^[a-zA-Z0-9._-]+$/.test(params.source)) throw new Error("Unsafe insights source rejected");
      args.push("--source", params.source);
    }
    const { stdout } = await this.runner(this.binPath, args, { timeoutMs: 60_000 });
    return { stdout };
  }

  /** Bounded log tail (`hermes logs`); follow mode is never requested from the service. */
  async hermesLogs(params?: {
    log?: string;
    lines?: number;
    level?: string;
    session?: string;
    since?: string;
    component?: string;
  }): Promise<{ stdout: string }> {
    const allowedLogs = ["agent", "errors", "gateway", "gui", "desktop", "update", "handoff", "list"];
    const log = params?.log ?? "agent";
    if (!allowedLogs.includes(log)) throw new Error(`Invalid log name: ${log}`);
    const args = ["logs", log, "-n", String(Math.min(500, Math.max(1, Math.trunc(params?.lines ?? 50))))];
    if (params?.level) {
      if (!["DEBUG", "INFO", "WARNING", "ERROR"].includes(params.level)) throw new Error("Invalid log level");
      args.push("--level", params.level);
    }
    if (params?.session) args.push("--session", params.session.slice(0, 256));
    if (params?.since && /^[0-9]+[smhd]$/.test(params.since)) args.push("--since", params.since);
    if (params?.component) {
      if (!["gateway", "agent", "tools", "cli", "cron", "gui"].includes(params.component)) {
        throw new Error("Invalid log component");
      }
      args.push("--component", params.component);
    }
    const { stdout } = await this.runner(this.binPath, args, { timeoutMs: 30_000 });
    return { stdout };
  }

  /** Static setup diagnosis (`hermes doctor`); never --fix/--live. Exit 1 = findings present (report on stdout). */
  async doctorReport(): Promise<{ stdout: string; exitCode: number }> {
    return this.runTolerant(["doctor"], { timeoutMs: 180_000, allowedExitCodes: [0, 1], requireStdout: true });
  }

  /** Component status (`hermes status --full|--deep`), keys redacted upstream. */
  async statusReport(params?: { deep?: boolean }): Promise<{ stdout: string }> {
    const args = ["status", params?.deep ? "--deep" : "--full"];
    const { stdout } = await this.runner(this.binPath, args, { timeoutMs: 60_000 });
    return { stdout };
  }

  /** Gateway monitoring posture (`hermes monitoring status`). */
  async monitoringStatus(): Promise<{ stdout: string }> {
    const { stdout } = await this.runner(this.binPath, ["monitoring", "status"], { timeoutMs: 30_000 });
    return { stdout };
  }

  /**
   * Gateway ensure (`hermes gateway ensure --json`): MUTATING — starts an
   * absent gateway and may replace an incompatible own-home one. Exposed
   * only as an audited owner POST. Codes per --help epilogue (0/2–7 all
   * carry a JSON verdict on stdout).
   */
  async gatewayEnsure(): Promise<{ stdout: string; exitCode: number }> {
    return this.runTolerant(["gateway", "ensure", "--json"], {
      timeoutMs: 75_000,
      allowedExitCodes: [0, 2, 3, 4, 5, 6, 7],
      requireStdout: true,
    });
  }

  async gatewayStatus(): Promise<{ stdout: string }> {
    const { stdout } = await this.runner(this.binPath, ["gateway", "status"], { timeoutMs: 30_000 });
    return { stdout };
  }

  async gatewayList(): Promise<{ stdout: string }> {
    const { stdout } = await this.runner(this.binPath, ["gateway", "list"], { timeoutMs: 30_000 });
    return { stdout };
  }

  /** Installed plugins as JSON (`hermes plugins list --json`). */
  async pluginsList(): Promise<{ stdout: string }> {
    const { stdout } = await this.runner(this.binPath, ["plugins", "list", "--json"], { timeoutMs: 30_000 });
    return { stdout };
  }

  async pluginShow(name: string): Promise<{ stdout: string }> {
    assertSafeSlug(name);
    const { stdout } = await this.runner(this.binPath, ["plugins", "show", name], { timeoutMs: 30_000 });
    return { stdout };
  }

  async pluginCapabilities(name?: string): Promise<{ stdout: string }> {
    const args = ["plugins", "capabilities"];
    if (name) {
      assertSafeSlug(name);
      args.push(name);
    }
    const { stdout } = await this.runner(this.binPath, args, { timeoutMs: 30_000 });
    return { stdout };
  }

  /** Allowlist proposals from approval history; never --apply from the service. */
  async approvalsSuggest(params?: {
    days?: number;
    minCount?: number;
    limit?: number;
  }): Promise<{ stdout: string; exitCode: number }> {
    const args = ["approvals", "suggest", "--json"];
    if (params?.days !== undefined) args.push("--days", String(Math.max(0, Math.trunc(params.days))));
    if (params?.minCount !== undefined) args.push("--min-count", String(Math.max(1, Math.trunc(params.minCount))));
    if (params?.limit !== undefined) args.push("--limit", String(Math.min(100, Math.max(1, Math.trunc(params.limit)))));
    return this.runTolerant(args, { timeoutMs: 120_000, allowedExitCodes: [0], requireStdout: true });
  }

  /**
   * Dry-run approval verdict (`hermes approvals test --json -- <words>`).
   * Exit codes are the verdict: 0 allow, 2 ask, 3 deny. Never executes.
   */
  async approvalsTest(params: { command: string; envType?: string }): Promise<{ stdout: string; exitCode: number }> {
    const words = params.command.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) throw new Error("Empty command");
    const args = ["approvals", "test", "--json"];
    if (params.envType) {
      if (!/^[a-zA-Z0-9._-]+$/.test(params.envType)) throw new Error("Unsafe env type rejected");
      args.push("--env-type", params.envType);
    }
    args.push("--", ...words);
    return this.runTolerant(args, { timeoutMs: 60_000, allowedExitCodes: [0, 2, 3], requireStdout: true });
  }

  /** Registry skill search as JSON (`hermes skills search <q> --json`). */
  async skillsSearchCatalog(params: { query: string; limit?: number; source?: string }): Promise<{ stdout: string }> {
    const q = params.query.trim();
    if (!q || q.startsWith("-")) throw new Error("Invalid skill search query");
    const args = ["skills", "search", q, "--json"];
    if (params.source) args.push("--source", params.source);
    if (params.limit !== undefined) args.push("--limit", String(Math.min(100, Math.max(1, Math.trunc(params.limit)))));
    const { stdout } = await this.runner(this.binPath, args, { timeoutMs: 60_000 });
    return { stdout };
  }

  /** Skill preview without installing (`hermes skills inspect <id>`). */
  async skillsInspect(identifier: string): Promise<{ stdout: string }> {
    const id = identifier.trim();
    if (!id || id.startsWith("-") || /[\s\\]/.test(id)) throw new Error("Invalid skill identifier");
    const { stdout } = await this.runner(this.binPath, ["skills", "inspect", id], { timeoutMs: 60_000 });
    return { stdout };
  }

  /** Hub update check (`hermes skills check [name]`); read-only. */
  async skillsCheck(name?: string): Promise<{ stdout: string }> {
    const args = ["skills", "check"];
    if (name) {
      assertSafeSlug(name);
      args.push(name);
    }
    const { stdout } = await this.runner(this.binPath, args, { timeoutMs: 120_000 });
    return { stdout };
  }

  /** Installed-skills listing (`hermes skills list`), optionally per-profile. */
  async skillsListCli(params?: {
    profileSlug?: string;
    source?: string;
    enabledOnly?: boolean;
  }): Promise<{ stdout: string }> {
    const args: string[] = [];
    if (params?.profileSlug) {
      assertSafeSlug(params.profileSlug);
      args.push("-p", params.profileSlug);
    }
    args.push("skills", "list");
    if (params?.source) {
      if (!["all", "hub", "builtin", "local"].includes(params.source)) throw new Error("Invalid skills source");
      args.push("--source", params.source);
    }
    if (params?.enabledOnly) args.push("--enabled-only");
    const { stdout } = await this.runner(this.binPath, args, { timeoutMs: 60_000 });
    return { stdout };
  }

  /** Authoritative profile list (`hermes profile list`); text passthrough. */
  async profileListCli(): Promise<{ stdout: string }> {
    const { stdout } = await this.runner(this.binPath, ["profile", "list"], { timeoutMs: 30_000 });
    return { stdout };
  }

  async profileShowCli(slug: string): Promise<{ stdout: string }> {
    assertSafeSlug(slug);
    const { stdout } = await this.runner(this.binPath, ["profile", "show", slug], { timeoutMs: 30_000 });
    return { stdout };
  }

  /** Sets a profile description (`hermes profile describe <name> --text=…`); --auto is never used. */
  async profileDescribe(slug: string, text: string): Promise<{ stdout: string }> {
    assertSafeSlug(slug);
    const { stdout } = await this.runner(this.binPath, ["profile", "describe", slug, `--text=${text.slice(0, 1000)}`], {
      timeoutMs: 30_000,
    });
    return { stdout };
  }

  /**
   * Creates a fresh profile WITHOUT clone modes: --clone/--clone-from copy
   * .env (secrets) and --clone-channels copies bot tokens, so they are
   * deliberately not offered through the service at all.
   */
  async profileCreateCli(params: {
    profileName: string;
    description?: string;
    noSkills?: boolean;
    noAlias?: boolean;
  }): Promise<{ stdout: string }> {
    if (!/^[a-z][a-z0-9._-]*$/.test(params.profileName)) throw new Error("Invalid profile name");
    const args = ["profile", "create", params.profileName];
    if (params.description) args.push(`--description=${params.description.slice(0, 500)}`);
    if (params.noSkills) args.push("--no-skills");
    if (params.noAlias) args.push("--no-alias");
    const { stdout } = await this.runner(this.binPath, args, { timeoutMs: 120_000 });
    return { stdout };
  }

  /** Per-profile session-store statistics (`hermes -p <slug> sessions stats`). */
  async sessionsStats(profileSlug?: string): Promise<{ stdout: string }> {
    const args: string[] = [];
    if (profileSlug) {
      assertSafeSlug(profileSlug);
      args.push("-p", profileSlug);
    }
    args.push("sessions", "stats");
    const { stdout } = await this.runner(this.binPath, args, { timeoutMs: 60_000 });
    return { stdout };
  }

  /**
   * Session export to stdout (`hermes -p <slug> sessions export - --format
   * jsonl|trace`); secrets redacted by default. md/qmd write files and are
   * not offered. Buffer overflow returns the captured prefix as truncated.
   */
  async sessionsExport(
    profileSlug: string | undefined,
    params?: { format?: "jsonl" | "trace"; sessionId?: string; redact?: boolean },
  ): Promise<{ stdout: string; truncated: boolean }> {
    const args: string[] = [];
    if (profileSlug) {
      assertSafeSlug(profileSlug);
      args.push("-p", profileSlug);
    }
    args.push("sessions", "export", "-", "--format", params?.format ?? "jsonl");
    if (params?.sessionId) {
      assertSafeSlug(params.sessionId);
      args.push("--session-id", params.sessionId);
    }
    if (params?.redact !== false) args.push("--redact");
    try {
      const { stdout } = await this.runner(this.binPath, args, { timeoutMs: 120_000 });
      return { stdout, truncated: false };
    } catch (err) {
      // Only a stdio buffer overflow is a truncation; other failures (CLI
      // errors, timeouts) must surface, not masquerade as partial exports.
      const e = err as { stdout?: unknown; code?: unknown };
      if (typeof e.stdout === "string" && e.stdout.length > 0 && e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
        return { stdout: e.stdout, truncated: true };
      }
      throw err;
    }
  }

  async setProfileModel(params: { profileSlug: string; model: string; provider?: string }): Promise<void> {
    assertSafeSlug(params.profileSlug);
    if (!/^[a-zA-Z0-9._:/-]+$/.test(params.model) || params.model.startsWith("-")) {
      throw new Error(`Unsafe model identifier rejected: ${params.model}`);
    }
    await this.runner(this.binPath, ["-p", params.profileSlug, "config", "set", "model.default", params.model]);
    if (params.provider) {
      if (!/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(params.provider)) {
        throw new Error(`Unsafe provider identifier rejected: ${params.provider}`);
      }
      await this.runner(this.binPath, ["-p", params.profileSlug, "config", "set", "model.provider", params.provider]);
    }
  }
}
