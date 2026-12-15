import type { TunnelProviderType, TunnelStatus } from "@hermes365/contracts";

export interface TunnelProvider {
  readonly type: TunnelProviderType;
  probeStatus(): Promise<TunnelStatus>;
}

export class ConfiguredTunnelProvider implements TunnelProvider {
  private cache: { at: number; status: TunnelStatus } | null = null;

  constructor(
    public readonly type: TunnelProviderType,
    private readonly publicBaseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async probeStatus(): Promise<TunnelStatus> {
    const lastCheckedAt = new Date().toISOString();
    if (this.type === "none") {
      return {
        provider: "none",
        connected: false,
        publicUrl: null,
        lastCheckedAt,
        detail: "Local-only mode (no remote tunnel configured)",
      };
    }

    const isHttps = this.publicBaseUrl.startsWith("https://");
    if (!isHttps) {
      return {
        provider: this.type,
        connected: false,
        publicUrl: null,
        lastCheckedAt,
        detail: `Awaiting HTTPS public URL for ${this.type}`,
      };
    }

    // Direct probe: ask the public URL for /healthz instead of trusting config.
    // Cached for 30s because health checks poll this frequently.
    const now = Date.now();
    if (this.cache && now - this.cache.at < 30_000) {
      return { ...this.cache.status, lastCheckedAt };
    }
    let connected = false;
    let detail = `Public URL unreachable via ${this.type} ingress at ${this.publicBaseUrl}`;
    try {
      const res = await this.fetchImpl(`${this.publicBaseUrl.replace(/\/+$/, "")}/healthz`, {
        signal: AbortSignal.timeout(3_000),
      });
      connected = res.ok;
      if (connected) detail = `Public URL responding via ${this.type} ingress at ${this.publicBaseUrl}`;
    } catch {
      connected = false;
    }
    const status: TunnelStatus = {
      provider: this.type,
      connected,
      publicUrl: this.publicBaseUrl,
      lastCheckedAt,
      detail,
    };
    this.cache = { at: now, status };
    return status;
  }
}
