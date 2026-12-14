import type { TunnelProviderType, TunnelStatus } from "@hermes365/contracts";

export interface TunnelProvider {
  readonly type: TunnelProviderType;
  probeStatus(): Promise<TunnelStatus>;
}

export class ConfiguredTunnelProvider implements TunnelProvider {
  constructor(
    public readonly type: TunnelProviderType,
    private readonly publicBaseUrl: string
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
    return {
      provider: this.type,
      connected: isHttps,
      publicUrl: isHttps ? this.publicBaseUrl : null,
      lastCheckedAt,
      detail: isHttps
        ? `Configured ${this.type} ingress at ${this.publicBaseUrl}`
        : `Awaiting HTTPS public URL for ${this.type}`,
    };
  }
}
