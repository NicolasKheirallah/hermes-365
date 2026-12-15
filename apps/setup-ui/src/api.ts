export interface ToolStatus {
  name: string;
  label: string;
  ok: boolean;
  version: string | null;
  required: boolean;
}

export interface SetupState {
  tools: ToolStatus[];
  modeDetected: "full" | "existing";
  envPresent: boolean;
  env: {
    publicBaseUrl: string | null;
    tunnelProvider: string | null;
    port: string | null;
    chiefOfStaff: string | null;
    entraClientIdMasked: string | null;
    entraConfigured: boolean;
    botSecretPresent: boolean;
    hermesKeyPresent: boolean;
  };
  tailscaleDomain: string | null;
  hermesProfiles: number;
  serviceRunning: boolean;
}

export type DeployMode = "full" | "existing" | "loopback";

export interface RunRequest {
  mode?: DeployMode;
  dryRun?: boolean;
  force?: boolean;
  uninstall?: boolean;
  purgeData?: boolean;
  only?: string[];
  publicDomain?: string;
  tunnelProvider?: "tailscale" | "cloudflare" | "devtunnel";
  region?: string;
}

export interface RunHandlers {
  onLog: (line: string) => void;
  onStage: (index: number, total: number, title: string) => void;
  onDone: (code: number) => void;
}

function authHeaders(token: string): HeadersInit {
  return { "x-setup-token": token };
}

export async function fetchState(token: string, fresh = false): Promise<SetupState> {
  const res = await fetch(fresh ? "/api/state?fresh=1" : "/api/state", { headers: authHeaders(token) });
  if (res.status === 401) throw new Error("unauthorized");
  if (!res.ok) throw new Error(`state request failed: HTTP ${res.status}`);
  return (await res.json()) as SetupState;
}

/** Stream a wizard run over SSE (fetch POST + ReadableStream). */
export async function runWizard(
  token: string,
  request: RunRequest,
  handlers: RunHandlers,
  signal?: AbortSignal,
): Promise<number> {
  const res = await fetch("/api/run", {
    method: "POST",
    headers: { ...authHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`could not start run: HTTP ${res.status} ${text}`.trim());
  }
  const body = res.body;
  if (!body) throw new Error("run response had no body");
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let exitCode = -1;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep = buffer.indexOf("\n\n");
    while (sep >= 0) {
      const frame = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      for (const frameLine of frame.split("\n")) {
        if (!frameLine.startsWith("data:")) continue;
        try {
          const event = JSON.parse(frameLine.slice(5).trim()) as Record<string, unknown>;
          if (event.type === "log" && typeof event.line === "string") handlers.onLog(event.line);
          else if (event.type === "stage") {
            handlers.onStage(
              Number(event.index ?? 0),
              Number(event.total ?? 8),
              String(event.title ?? ""),
            );
          } else if (event.type === "done") {
            exitCode = Number(event.code ?? -1);
            handlers.onDone(exitCode);
          }
        } catch {
          // ignore malformed frames; the wizard's own text still arrives as log lines
        }
      }
      sep = buffer.indexOf("\n\n");
    }
  }
  return exitCode;
}

export async function stopRun(token: string): Promise<void> {
  await fetch("/api/stop", { method: "POST", headers: authHeaders(token) }).catch(() => undefined);
}

export function initialToken(): string {
  // Fragment-delivered token first (audit SEC-7); query form kept for
  // backward compatibility with already-printed launch URLs.
  const fromHash = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("token");
  const fromQuery = new URLSearchParams(window.location.search).get("token");
  const fromUrl = fromHash ?? fromQuery;
  if (fromUrl) {
    sessionStorage.setItem("h365-setup-token", fromUrl);
    const url = new URL(window.location.href);
    url.searchParams.delete("token");
    url.hash = "";
    window.history.replaceState(null, "", url.toString());
    return fromUrl;
  }
  return sessionStorage.getItem("h365-setup-token") ?? "";
}
