import * as teamsJs from "@microsoft/teams-js";
import {
  createNestablePublicClientApplication,
  PublicClientApplication,
  type IPublicClientApplication,
} from "@azure/msal-browser";
import type { TeamsThemeMode } from "@hermes365/ui";

export interface TeamsHostContext {
  inTeams: boolean;
  themeMode: TeamsThemeMode;
  channelId: string | null;
  teamId: string | null;
}

function normalizeTheme(raw?: string): TeamsThemeMode {
  if (raw === "dark") return "dark";
  if (raw === "contrast") return "contrast";
  return "default";
}

export async function initializeTeamsHost(
  onThemeChange: (mode: TeamsThemeMode) => void
): Promise<TeamsHostContext> {
  try {
    await teamsJs.app.initialize();
    const ctx = await teamsJs.app.getContext();
    const initialMode = normalizeTheme(ctx.app.theme);
    teamsJs.app.registerOnThemeChangeHandler((theme) => {
      onThemeChange(normalizeTheme(theme));
    });
    return {
      inTeams: true,
      themeMode: initialMode,
      channelId: ctx.channel?.id ?? null,
      teamId: ctx.team?.groupId ?? null,
    };
  } catch {
    const prefersDark =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-color-scheme: dark)").matches;
    return {
      inTeams: false,
      themeMode: prefersDark ? "dark" : "default",
      channelId: null,
      teamId: null,
    };
  }
}

export class HermesAuthClient {
  private msalApp: IPublicClientApplication | null = null;
  private inTeams = false;
  private scopes: string[] = ["User.Read"];
  private clientId: string;
  private tenantId: string;
  private publicHost: string;

  constructor() {
    this.clientId = (import.meta.env.VITE_ENTRA_CLIENT_ID as string | undefined) ?? "";
    this.tenantId = (import.meta.env.VITE_ENTRA_TENANT_ID as string | undefined) ?? "";
    this.publicHost = typeof window !== "undefined" ? window.location.host : "";
    this.updateScopes();
  }

  private updateScopes(): void {
    const host = this.publicHost || (typeof window !== "undefined" ? window.location.host : "");
    this.scopes = this.clientId
      ? [`api://${host}/${this.clientId}/access_as_user`]
      : ["User.Read"];
  }

  get isConfigured(): boolean {
    return Boolean(this.clientId && this.tenantId);
  }

  async init(inTeams: boolean): Promise<void> {
    this.inTeams = inTeams;

    // Load non-secret Entra clientId / tenantId dynamically from the local integration service
    if (!this.isConfigured) {
      try {
        const res = await fetch("/app-config.json");
        if (res.ok) {
          const cfg = (await res.json()) as {
            entraClientId?: string;
            entraTenantId?: string;
            publicHost?: string;
          };
          if (cfg.entraClientId) this.clientId = cfg.entraClientId;
          if (cfg.entraTenantId) this.tenantId = cfg.entraTenantId;
          if (cfg.publicHost) this.publicHost = cfg.publicHost;
          this.updateScopes();
        }
      } catch {
        // Fallback to build-time env if /app-config.json is unavailable
      }
    }

    if (!this.isConfigured) return;

    const config = {
      auth: {
        clientId: this.clientId,
        authority: `https://login.microsoftonline.com/${this.tenantId}`,
        redirectUri: window.location.origin + "/app/",
      },
    };

    try {
      if (inTeams) {
        this.msalApp = await createNestablePublicClientApplication(config);
      } else {
        const pca = new PublicClientApplication(config);
        await pca.initialize();
        this.msalApp = pca;
      }
    } catch {
      this.msalApp = null;
    }
  }

  async acquireAccessToken(): Promise<string | null> {
    // 1. Prefer Teams native SSO getAuthToken when inside Teams (zero popup friction on teams.cloud.microsoft)
    if (this.inTeams) {
      try {
        const ssoToken = await teamsJs.authentication.getAuthToken();
        if (ssoToken) return ssoToken;
      } catch {
        // Fall through to MSAL NAA
      }
    }
    return this.acquireScopes(this.scopes);
  }

  /**
   * Acquires incremental least-privilege Microsoft Graph delegated tokens (e.g. Sites.Selected,
   * Tasks.ReadWrite, Calendars.Read, Mail.ReadWrite) via MSAL NAA.
   */
  async acquireGraphToken(graphScopes: string[]): Promise<string | null> {
    return this.acquireScopes(graphScopes);
  }

  private async acquireScopes(scopes: string[]): Promise<string | null> {
    if (!this.msalApp) return null;
    const accounts = this.msalApp.getAllAccounts();
    try {
      const result = await this.msalApp.acquireTokenSilent({
        scopes,
        account: accounts[0],
      });
      return result.accessToken;
    } catch {
      try {
        const interactive = await this.msalApp.acquireTokenPopup({
          scopes,
        });
        return interactive.accessToken;
      } catch {
        return null;
      }
    }
  }
}
