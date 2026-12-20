let teamsJsModule: typeof import("@microsoft/teams-js") | null = null;

/** Lazily load TeamsJS so standalone web visitors don't pay its bundle cost. */
async function loadTeamsJs(): Promise<typeof import("@microsoft/teams-js")> {
  if (!teamsJsModule) {
    teamsJsModule = await import("@microsoft/teams-js");
  }
  return teamsJsModule;
}
import type { CacheLookupPolicy, IPublicClientApplication } from "@azure/msal-browser";

let msalModule: typeof import("@azure/msal-browser") | null = null;

/** Lazily load MSAL so the ~75KB auth vendor chunk is not eager on first paint. */
async function loadMsal(): Promise<typeof import("@azure/msal-browser")> {
  if (!msalModule) {
    msalModule = await import("@azure/msal-browser");
  }
  return msalModule;
}
import type { TeamsThemeMode } from "@hermes365/ui";

export interface TeamsHostContext {
  inTeams: boolean;
  themeMode: TeamsThemeMode;
  channelId: string | null;
  teamId: string | null;
}

/**
 * Standalone (non-Teams) theme detection (audit UI-1): dark from
 * prefers-color-scheme, contrast from prefers-contrast. A persisted manual
 * choice (hermes365-theme, written by App outside Teams) wins over media.
 */
export function detectStandaloneThemeMode(): TeamsThemeMode {
  try {
    const stored = window.localStorage?.getItem("hermes365-theme");
    if (stored === "dark" || stored === "contrast" || stored === "default") return stored;
  } catch {
    // Storage unavailable: fall through to media detection.
  }
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-contrast: more)").matches) return "contrast";
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches) return "dark";
  return "default";
}

function normalizeTheme(raw?: string): TeamsThemeMode {
  if (raw === "dark") return "dark";
  if (raw === "contrast") return "contrast";
  return "default";
}

export async function initializeTeamsHost(onThemeChange: (mode: TeamsThemeMode) => void): Promise<TeamsHostContext> {
  const standaloneFallback = (): TeamsHostContext => ({
    inTeams: false,
    themeMode: detectStandaloneThemeMode(),
    channelId: null,
    teamId: null,
  });
  // Skip the TeamsJS chunk entirely when no Teams host can exist: the SDK's
  // own initializeCommunication requires a parent window (framed or opener)
  // or the mobile frameless nativeInterface, and otherwise rejects with
  // "No Parent window found" into the exact fallback below. Gating on those
  // three signals is therefore behavior-identical for direct-nav standalone
  // boots and saves the ~92KB chunk (plus its validOrigins CDN prefetch).
  // A pure framed-only gate would break Teams mobile (top-level webview).
  const hostWindow = window as unknown as { nativeInterface?: unknown };
  const mayBeInTeams =
    typeof window !== "undefined" &&
    (window.self !== window.top || window.opener !== null || Boolean(hostWindow.nativeInterface));
  if (!mayBeInTeams) return standaloneFallback();
  try {
    const teamsJs = await loadTeamsJs();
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
    return standaloneFallback();
  }
}

export class HermesAuthClient {
  private msalApp: IPublicClientApplication | null = null;
  private inTeams = false;
  private scopes: string[] = ["User.Read"];
  private clientId: string;
  private tenantId: string;
  private publicHost: string;
  /** Last token-acquisition failure (user-presentable), cleared on success. */
  authError: string | null = null;
  private initPromise: Promise<void> | null = null;
  private silentCachePolicy: CacheLookupPolicy | undefined;

  constructor() {
    this.clientId = (import.meta.env.VITE_ENTRA_CLIENT_ID as string | undefined) ?? "";
    this.tenantId = (import.meta.env.VITE_ENTRA_TENANT_ID as string | undefined) ?? "";
    this.publicHost = typeof window !== "undefined" ? window.location.host : "";
    this.updateScopes();
  }

  private updateScopes(): void {
    const host = this.publicHost || (typeof window !== "undefined" ? window.location.host : "");
    this.scopes = this.clientId ? [`api://${host}/${this.clientId}/access_as_user`] : ["User.Read"];
  }

  get isConfigured(): boolean {
    return Boolean(this.clientId && this.tenantId);
  }

  /**
   * Record Teams-host context WITHOUT loading MSAL. Full MSAL init is
   * deferred to the first token acquisition (see acquireScopes), so the
   * common Teams-SSO boot path never pays the MSAL chunk cost.
   */
  setInTeams(inTeams: boolean): void {
    this.inTeams = inTeams;
  }

  /** Idempotent full init (app-config fetch + MSAL app creation). */
  init(inTeams: boolean, forceLoad = false): Promise<void> {
    this.inTeams = inTeams;
    if (forceLoad) {
      this.initPromise = this.doInit(true);
    } else {
      this.initPromise ??= this.doInit(false);
    }
    return this.initPromise;
  }

  /** True when localStorage holds any MSAL account registry/token keys. */
  private hasCachedAccount(): boolean {
    try {
      const registry = window.localStorage.getItem("msal.2.account.keys");
      if (registry && registry !== "[]" && registry !== "{}") return true;
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i);
        if (key?.startsWith("msal.2.") && key.includes("accesstoken")) return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  private async doInit(forceLoad = false): Promise<void> {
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

    // Signed-out standalone boot: with no cached account MSAL can only
    // return null — skip its ~339KB chunk + init entirely (measured cold
    // boot). Interactive sign-in force-loads via init(..., true) below.
    // Teams always inits (host account arrives via the NAA bridge).
    if (!forceLoad && !this.inTeams && !this.hasCachedAccount()) {
      this.authError =
        "Session expired or permission not granted (no account). Sign in / Connect Microsoft 365 to reconnect.";
      return;
    }

    const config = {
      auth: {
        clientId: this.clientId,
        authority: `https://login.microsoftonline.com/${this.tenantId}`,
        redirectUri: `${window.location.origin}/app/`,
      },
      // Persist accounts/refresh tokens across browser sessions. The MSAL
      // default (sessionStorage) loses them on tab close, which made Graph
      // silent acquisition fail with "not connected" at every new session
      // despite tenant-side consent existing. This app's rendering never
      // injects raw HTML (text-node markdown), so the localStorage tradeoff
      // is acceptable here.
      cache: {
        cacheLocation: "localStorage" as const,
      },
    };

    try {
      const msal = await loadMsal();
      // Skip MSAL's silent-iframe renewal leg: prod CSP has no frame-src
      // for login.microsoftonline.com, so that leg can only burn its full
      // 10s hash timeout before failing (measured R37/R38). Cache +
      // refresh-token redemption still renew silently; popup is the
      // interactive fallback. Teams NAA bridge honors this policy too.
      this.silentCachePolicy = msal.CacheLookupPolicy.AccessTokenAndRefreshToken;
      if (this.inTeams) {
        this.msalApp = await msal.createNestablePublicClientApplication(config);
      } else {
        const pca = new msal.PublicClientApplication(config);
        await pca.initialize();
        await pca.handleRedirectPromise().catch(() => null);
        this.msalApp = pca;
      }
    } catch {
      this.msalApp = null;
      this.authError = "Could not initialise Microsoft sign-in.";
    }
  }

  /** Shared in-flight acquisition: concurrent callers (the first workspace
   * refresh fires five requests at once) must not race MSAL's cache-refresh
   * redemption against itself. Cold-cache, every racer used to fail silent
   * acquisition and surface a transient 401 banner that mysteriously healed
   * on the next refresh. */
  private tokenInFlight: Promise<string | null> | null = null;

  async acquireAccessToken(): Promise<string | null> {
    if (this.tokenInFlight) return this.tokenInFlight;
    this.tokenInFlight = this.acquireAccessTokenImpl().finally(() => {
      this.tokenInFlight = null;
    });
    return this.tokenInFlight;
  }

  private async acquireAccessTokenImpl(): Promise<string | null> {
    // 1. Prefer Teams native SSO getAuthToken when inside Teams (zero popup friction on teams.cloud.microsoft)
    if (this.inTeams) {
      try {
        const teamsJs = await loadTeamsJs();
        const ssoToken = await teamsJs.authentication.getAuthToken();
        if (ssoToken) {
          this.authError = null;
          return ssoToken;
        }
      } catch {
        // Fall through to MSAL NAA
      }
    }
    // Silent only: never force a popup on page load (popup blockers + surprise redirects).
    return this.acquireScopes(this.scopes, false);
  }

  /**
   * Explicit user-gesture sign-in for the app API scope (popup).
   */
  async signIn(): Promise<boolean> {
    const token = await this.acquireScopes(this.scopes, true);
    return token !== null;
  }

  /**
   * Acquires incremental least-privilege Microsoft Graph delegated tokens (e.g. Sites.Selected,
   * Tasks.ReadWrite, Calendars.Read, Mail.ReadWrite) via MSAL NAA. Silent by default;
   * use the interactive variant behind an explicit "Connect Microsoft 365" action.
   */
  async acquireGraphToken(graphScopes: string[]): Promise<string | null> {
    const token = await this.acquireScopes(graphScopes, false);
    if (!token) {
      // Surface WHY silent acquisition failed (expired session, missing
      // consent for a scope, network) instead of a bare null the caller can
      // only render as a generic "not connected".
      throw new Error(this.authError ?? "Microsoft Graph silent token acquisition failed.");
    }
    return token;
  }

  async acquireGraphTokenInteractive(graphScopes: string[]): Promise<boolean> {
    const token = await this.acquireScopes(graphScopes, true);
    return token !== null;
  }

  /**
   * Acquires a delegated Microsoft Work IQ token (`api://workiq.svc.cloud.microsoft/WorkIQAgent.Ask`)
   * via MSAL NAA. Requires tenant admin consent and Work IQ Copilot Credits.
   */
  async acquireWorkIQToken(): Promise<string | null> {
    const token = await this.acquireScopes(["api://workiq.svc.cloud.microsoft/WorkIQAgent.Ask"], false);
    if (!token) {
      throw new Error(this.authError ?? "Work IQ silent token acquisition failed.");
    }
    return token;
  }

  async acquireWorkIQTokenInteractive(): Promise<boolean> {
    const token = await this.acquireScopes(["api://workiq.svc.cloud.microsoft/WorkIQAgent.Ask"], true);
    return token !== null;
  }

  private async acquireScopes(scopes: string[], interactive: boolean): Promise<string | null> {
    // First actual token need: run full MSAL init now (single-flight).
    await this.init(this.inTeams);
    if (!this.msalApp && interactive && !this.inTeams) {
      // A previous no-account skip left msalApp null; interactive sign-in
      // needs the real client — force the full load now.
      await this.init(this.inTeams, true);
    }
    if (!this.msalApp) {
      this.authError ??= this.isConfigured
        ? "Microsoft sign-in is not ready yet."
        : "Microsoft sign-in is not configured on this deployment.";
      return null;
    }
    const accounts = this.msalApp.getAllAccounts();
    if (!interactive && accounts.length === 0) {
      this.authError =
        "Session expired or permission not granted (no account). Sign in / Connect Microsoft 365 to reconnect.";
      return null;
    }
    try {
      const result = await this.msalApp.acquireTokenSilent({
        scopes,
        account: accounts[0],
        cacheLookupPolicy: this.silentCachePolicy,
      });
      this.authError = null;
      return result.accessToken;
    } catch (silentErr) {
      if (!interactive) {
        const detail = (silentErr instanceof Error ? silentErr.message : String(silentErr)).slice(0, 200);
        this.authError = `Session expired or permission not granted (${detail}). Sign in / Connect Microsoft 365 to reconnect.`;
        return null;
      }
      try {
        const result = await this.msalApp.acquireTokenPopup({ scopes });
        this.authError = null;
        return result.accessToken;
      } catch (popupErr) {
        this.authError =
          popupErr instanceof Error && popupErr.message
            ? `Sign-in failed: ${popupErr.message}`
            : silentErr instanceof Error
              ? `Sign-in failed: ${silentErr.message}`
              : "Sign-in failed.";
        return null;
      }
    }
  }
}
