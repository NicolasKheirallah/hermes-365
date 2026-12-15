import { assertSafeSlug, type CommandRunner } from "./hermes-cli-bridge.js";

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
