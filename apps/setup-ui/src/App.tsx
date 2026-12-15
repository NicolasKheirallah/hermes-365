import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  fetchState,
  initialToken,
  runWizard,
  stopRun,
  type DeployMode,
  type RunRequest,
  type SetupState,
} from "./api.js";
import {
  IconAlert,
  IconCheck,
  IconChevron,
  IconCopy,
  IconLock,
  IconMoon,
  IconPlay,
  IconRefresh,
  IconShield,
  IconStop,
  IconSun,
  IconTrash,
  IconX,
} from "./icons.js";

const STAGE_TITLES = [
  "Tools & prerequisites",
  "Deployment mode",
  "Hermes gateway",
  "Public URL",
  "Entra + Azure Bot",
  "Configuration",
  "Build & service",
  "Verify & next steps",
] as const;

const STAGE_IDS = ["tools", "mode", "hermes", "tunnel", "azure", "config", "build", "verify"] as const;

type StageState = "pending" | "running" | "done" | "skipped";

function RadioCard({
  name,
  checked,
  onChange,
  title,
  desc,
  disabled,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  title: string;
  desc?: string;
  disabled?: boolean;
}) {
  return (
    <label className="radio">
      <input type="radio" name={name} checked={checked} onChange={onChange} disabled={disabled} />
      <span className="radio-face">
        <span className="radio-dot" aria-hidden="true" />
        <span className="radio-text">
          <span className="radio-title">{title}</span>
          {desc ? <span className="radio-desc">{desc}</span> : null}
        </span>
      </span>
    </label>
  );
}

function SwitchRow({
  checked,
  onChange,
  label,
  sub,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  sub?: string;
  disabled?: boolean;
}) {
  const labelId = useId();
  return (
    // The whole row is the switch: one native <button> makes Enter/Space
    // activation, visible focus, and the disabled state browser-provided
    // instead of re-implemented on a clickable <div> around a button.
    // The 24px track (.switch) is visual only; .switch-row's min-height
    // gives the row its >=36px hit area (see index.css).
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelId}
      className="switch-row"
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className={`switch${checked ? " on" : ""}`} aria-hidden="true">
        <span className="switch-knob" aria-hidden="true" />
      </span>
      <span className="switch-label" id={labelId}>
        {label}
        {sub ? <small>{sub}</small> : null}
      </span>
    </button>
  );
}

function ConsoleLine({ line }: { line: string }) {
  const trimmed = line.trim();
  let cls = "cline";
  if (trimmed.startsWith("▸")) cls += " c-stage";
  else if (trimmed.startsWith("✗")) cls += " c-err";
  else if (trimmed.includes("[dry-run]")) cls += " c-dim";
  const glyph = /^(\s*)([✓⚠])(.*)$/.exec(line);
  if (glyph && !trimmed.startsWith("▸") && !trimmed.startsWith("✗")) {
    return (
      <div className={cls}>
        {glyph[1]}
        <span className={glyph[2] === "✓" ? "c-ok" : "c-warn"}>{glyph[2]}</span>
        {glyph[3]}
      </div>
    );
  }
  return <div className={cls}>{line || " "}</div>;
}

function SuccessIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" opacity="0.4" />
      <path d="M8.5 12.5l2.4 2.4L15.7 10" />
    </svg>
  );
}

function Card({
  title,
  right,
  children,
  className = "",
  cardRef,
}: {
  title: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  cardRef?: React.Ref<HTMLDivElement>;
}) {
  return (
    <section className={`card ${className}`} ref={cardRef}>
      <div className="card-head">
        <h2>{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

export default function App() {
  const [token] = useState(() => initialToken());
  const [dark, setDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("h365-setup-theme");
      if (saved) return saved === "dark";
    } catch {
      // storage unavailable; fall through to the OS preference
    }
    // First visit: honor the OS color scheme instead of always forcing
    // dark. index.html's pre-mount inline script applies this same
    // saved-choice/OS-scheme resolution before first paint.
    return typeof window.matchMedia === "function"
      ? !window.matchMedia("(prefers-color-scheme: light)").matches
      : true;
  });
  const [state, setState] = useState<SetupState | null>(null);
  const [stateError, setStateError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<DeployMode>("full");
  const modeTouched = useRef(false);
  const [scope, setScope] = useState<"full" | "verify">("full");
  const [dryRun, setDryRun] = useState(false);
  const [force, setForce] = useState(false);
  const [purgeData, setPurgeData] = useState(false);
  const [confirmUninstall, setConfirmUninstall] = useState(false);
  const [stagesOpen, setStagesOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [stageStates, setStageStates] = useState<StageState[]>(() => STAGE_TITLES.map(() => "pending"));
  const [result, setResult] = useState<{ code: number; uninstall: boolean } | null>(null);
  const [domainOverride, setDomainOverride] = useState("");
  const [tunnelProviderSel, setTunnelProviderSel] = useState<string>("auto");
  const [region, setRegion] = useState("");
  const [selectedStages, setSelectedStages] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [copyDomainFailed, setCopyDomainFailed] = useState(false);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const consoleRef = useRef<HTMLDivElement | null>(null);
  const consoleCardRef = useRef<HTMLDivElement | null>(null);
  const atBottomRef = useRef(true);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const invokerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    try {
      localStorage.setItem("h365-setup-theme", dark ? "dark" : "light");
    } catch {
      // storage unavailable; theme still applies for this session
    }
  }, [dark]);

  useEffect(() => {
    if (!confirmUninstall) return;
    // Remember the invoker before moving focus in, so closing (Esc,
    // Cancel, or confirming) returns focus to it instead of <body>.
    const invoker = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setConfirmUninstall(false);
        return;
      }
      if (e.key !== "Tab") return;
      // Simple trap: keep Tab cycling inside the dialog.
      const focusables = Array.from(
        modalRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [],
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (invoker && invoker.isConnected) invoker.focus();
    };
  }, [confirmUninstall]);

  const loadState = useCallback(async (fresh = false) => {
    setLoading(true);
    try {
      const next = await fetchState(token, fresh);
      setState(next);
      setStateError(null);
      if (!modeTouched.current) setMode(next.modeDetected);
    } catch (err) {
      setStateError(
        err instanceof Error && err.message === "unauthorized"
          ? "unauthorized"
          : `Could not load detection state: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (token) void loadState();
    else setLoading(false);
  }, [token, loadState]);

  useEffect(() => {
    const el = consoleRef.current;
    if (el && atBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const startRun = useCallback(
    async (request: RunRequest, confirmationLabel: string) => {
      const controller = new AbortController();
      abortRef.current = controller;
      setRunning(true);
      setResult(null);
      setStageStates(STAGE_TITLES.map(() => "pending"));
      atBottomRef.current = true;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      consoleCardRef.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
      setLines((prev) => [...prev.slice(-300), `$ hermes365-setup ${confirmationLabel}`]);
      let sawDone = false;
      try {
        const hasOnly = Boolean(request.only?.length);
        const code = await runWizard(
          token,
          request,
          {
            onLog: (line) => setLines((prev) => [...prev.slice(-400), line]),
            onStage: (index) => {
              setStageStates((prev) =>
                prev.map((s, i) => {
                  if (i < index - 1) return s === "done" ? s : hasOnly ? "skipped" : "done";
                  if (i === index - 1) return "running";
                  return s;
                }),
              );
            },
            onDone: (c) => {
              sawDone = true;
              setResult({ code: c, uninstall: Boolean(request.uninstall) });
              if (c === 0) {
                setStageStates((prev) => prev.map((s) => (s === "running" ? "done" : s)));
              }
            },
          },
          controller.signal,
        );
        if (!sawDone) setResult({ code, uninstall: Boolean(request.uninstall) });
      } catch (err) {
        const aborted = controller.signal.aborted;
        setLines((prev) => [...prev, aborted ? "(stopped by user)" : `✗ ${err instanceof Error ? err.message : String(err)}`]);
        setResult({ code: aborted ? -2 : -1, uninstall: Boolean(request.uninstall) });
      } finally {
        setRunning(false);
        abortRef.current = null;
        if (token) void loadState();
      }
    },
    [token, loadState],
  );

  const deployRequest = (): RunRequest => {
    const extras: RunRequest = {};
    const domain = domainOverride.trim();
    if (domain && mode !== "loopback") extras.publicDomain = domain;
    if (tunnelProviderSel !== "auto" && mode !== "loopback") {
      extras.tunnelProvider = tunnelProviderSel as RunRequest["tunnelProvider"];
    }
    const cleanRegion = region.trim();
    if (cleanRegion) extras.region = cleanRegion;
    if (selectedStages.length > 0) return { only: selectedStages, dryRun, ...extras };
    return scope === "verify" ? { only: ["verify"], dryRun, ...extras } : { mode, dryRun, force, ...extras };
  };

  // Per-control feedback: the console Copy button and the domain copy
  // icon each pass their own setter, so they never light each other up.
  const copyText = useCallback(
    async (text: string, setDone: (done: boolean) => void, setFailed: (failed: boolean) => void) => {
      try {
        await navigator.clipboard.writeText(text);
        setFailed(false);
        setDone(true);
        setTimeout(() => setDone(false), 2000);
      } catch {
        // Clipboard unavailable (permissions): say so on the button instead
        // of silently doing nothing; manual selection still works.
        setFailed(true);
        setTimeout(() => setFailed(false), 3000);
      }
    },
    [],
  );

  const toggleStage = useCallback((id: string, checked: boolean) => {
    setSelectedStages((prev) => (checked ? [...prev, id] : prev.filter((s) => s !== id)));
  }, []);

  const stop = useCallback(async () => {
    abortRef.current?.abort();
    await stopRun(token);
  }, [token]);

  const doneCount = stageStates.filter((s) => s === "done").length;
  const progressValue = result?.code === 0 && !result.uninstall ? 1 : doneCount / STAGE_TITLES.length;
  const detectedDomain = state?.tailscaleDomain ?? state?.env.publicBaseUrl ?? null;

  const doUninstall = () => {
    setConfirmUninstall(false);
    void startRun(
      { uninstall: true, purgeData, dryRun },
      `uninstall${purgeData ? " --purge-data" : ""}${dryRun ? " --dry-run" : ""}`,
    );
  };

  return (
    <>
      <div className="shell">
        <header className="topbar">
          <div>
            <h1>Hermes 365 Setup</h1>
            <p className="sub">
              Installs Hermes 365 on this machine, stage by stage. Same wizard as <code>pnpm setup</code>. Every
              value below is detected, not entered.
            </p>
            <p className="topology">
              Teams ── Funnel (HTTPS) ──▶ 127.0.0.1:3978 ──▶ Hermes gateway :8642 ──▶ your agents
            </p>
          </div>
          <div className="top-actions">
            <span className="badge badge-brand">
              <IconLock size={12} /> Loopback only · 127.0.0.1
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
              onClick={() => setDark((d) => !d)}
            >
              {dark ? <IconSun size={19} /> : <IconMoon size={19} />}
            </button>
          </div>
        </header>

        {!token ? (
          <section className="card">
            <h2>Access token required</h2>
            <p className="muted" style={{ marginTop: 8 }}>
              Open this page from the link printed by <code>pnpm setup:ui</code>. It carries a per-launch token.
              Bookmarks from a previous launch are stale by design.
            </p>
          </section>
        ) : loading && !state ? (
          <div className="center-state" role="status">
            <span className="spinner" aria-hidden="true" />
            <span>Detecting your machine: tools, configuration, tunnel…</span>
          </div>
        ) : stateError || !state ? (
          <div className="banner banner-err" role="alert">
            <span className="banner-ico">
              <IconAlert size={20} />
            </span>
            <div>
              <strong>Could not load detection state</strong>
              {stateError === "unauthorized"
                ? "The access token is missing or stale. Re-launch with pnpm setup:ui and open the fresh URL it prints."
                : (stateError ?? "unknown error")}
            </div>
            {stateError !== "unauthorized" ? (
              <button type="button" className="btn btn-sm" onClick={() => void loadState(true)}>
                Try again
              </button>
            ) : null}
          </div>
        ) : (
          <main className="layout">
            <div className="col">
              <Card
                title="Prerequisites"
               
               
                className="ord-1"
                right={
                  <button type="button" className="btn btn-ghost btn-sm" disabled={running} onClick={() => void loadState(true)}>
                    <IconRefresh size={15} /> Re-check
                  </button>
                }
              >
                <div className="stack">
                  {state.tools.map((tool) => (
                    <div key={tool.name} className="row">
                      <div className="row-name">
                        <span className="nm">{tool.label}</span>
                        <span className="ver">{tool.ok ? (tool.version ?? "found") : "not found"}</span>
                      </div>
                      <span className={`badge ${tool.ok ? "badge-ok" : "badge-bad"}`}>{tool.ok ? "Found" : "Missing"}</span>
                    </div>
                  ))}
                  {state.tools.some((t) => !t.ok && t.required) ? (
                    <div className="banner banner-warn">
                      <span className="banner-ico">
                        <IconAlert size={18} />
                      </span>
                      <div>
                        <strong>Required tool missing</strong>
                        Install the missing tool(s) above (the CLI wizard offers the exact command), then Re-check.
                      </div>
                    </div>
                  ) : null}
                </div>
              </Card>

              <Card title="Detected configuration" className="ord-2">
                <div className="stack">
                  <div className="row">
                    <span className="kv-label">Detected mode</span>
                    <span className="badge badge-brand">
                      {state.modeDetected === "existing" ? "Reuse existing" : "Fresh full setup"}
                    </span>
                  </div>
                  <div className="row">
                    <span className="kv-label">Public domain</span>
                    <span className="kv-value">
                      {detectedDomain ?? "not detected yet"}
                      {detectedDomain ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          aria-label={
                            copiedDomain
                              ? "Copied public domain"
                              : copyDomainFailed
                                ? "Copy failed — select the domain text manually"
                                : "Copy public domain"
                          }
                          onClick={() =>
                            void copyText(
                              `https://${detectedDomain.replace(/^https?:\/\//, "")}`,
                              setCopiedDomain,
                              setCopyDomainFailed,
                            )
                          }
                        >
                          {copiedDomain ? <IconCheck size={14} /> : <IconCopy size={14} />}
                        </button>
                      ) : null}
                    </span>
                  </div>
                  <div className="row">
                    <span className="kv-label">Tunnel</span>
                    <span className="kv-value">{state.env.tunnelProvider ?? "not set"}</span>
                  </div>
                  <div className="row">
                    <span className="kv-label">Hermes profiles</span>
                    <span className="kv-value">{state.hermesProfiles > 0 ? `${state.hermesProfiles} found` : "none found"}</span>
                  </div>
                  <div className="row">
                    <span className="kv-label">Entra app</span>
                    <span className="kv-value">
                      {state.env.entraConfigured ? (state.env.entraClientIdMasked ?? "configured") : "not configured"}
                    </span>
                  </div>
                  <div className="row">
                    <span className="kv-label">Bot secret in .env</span>
                    <span className="kv-value">{state.env.botSecretPresent ? "Present" : "Missing"}</span>
                  </div>
                  <div className="row">
                    <span className="kv-label">Hermes API key in .env</span>
                    <span className="kv-value">{state.env.hermesKeyPresent ? "Present" : "Missing"}</span>
                  </div>
                  <div className="row">
                    <span className="kv-label">Service on :{state.env.port ?? "3978"}</span>
                    <span className="kv-value">{state.serviceRunning ? "Running" : "Stopped"}</span>
                  </div>
                </div>
              </Card>

              <Card title="Deploy" className="ord-3 deploy-card">
                <div className="stack">
                  <div className="field">
                    <span className="flabel" id="mode-label">Deployment mode</span>
                    <div className="radio-group" role="radiogroup" aria-labelledby="mode-label">
                      <RadioCard
                        name="mode"
                        checked={mode === "full"}
                        onChange={() => { modeTouched.current = true; setMode("full"); }}
                        title="Full setup (recommended)"
                        desc="Tailscale Funnel + Entra/Bot provisioning + Teams package + background service"
                        disabled={running}
                      />
                      <RadioCard
                        name="mode"
                        checked={mode === "existing"}
                        onChange={() => { modeTouched.current = true; setMode("existing"); }}
                        title="Reuse existing configuration"
                        desc="Keep the Entra/Bot ids already in .env; rebuild and reinstall"
                        disabled={running}
                      />
                      <RadioCard
                        name="mode"
                        checked={mode === "loopback"}
                        onChange={() => { modeTouched.current = true; setMode("loopback"); }}
                        title="Local only"
                        desc="No Azure, no tunnel. Run the web UI on this machine only"
                        disabled={running}
                      />
                    </div>
                  </div>

                  <div className="field">
                    <span className="flabel" id="scope-label">Run scope</span>
                    <div className="radio-group" role="radiogroup" aria-labelledby="scope-label">
                      <RadioCard
                        name="scope"
                        checked={scope === "full"}
                        onChange={() => setScope("full")}
                        title="Full wizard run (all 8 stages)"
                        disabled={running || selectedStages.length > 0}
                      />
                      <RadioCard
                        name="scope"
                        checked={scope === "verify"}
                        onChange={() => setScope("verify")}
                        title="Verification only"
                        desc="Stage 8 against the running service"
                        disabled={running || selectedStages.length > 0}
                      />
                    </div>
                  </div>

                  <SwitchRow
                    checked={dryRun}
                    onChange={setDryRun}
                    label="Dry run"
                    sub="Preview only. Changes nothing on disk or in Azure"
                    disabled={running}
                  />
                  <SwitchRow
                    checked={force}
                    onChange={setForce}
                    label="Force rebuild & reinstall"
                    disabled={running || scope === "verify" || selectedStages.length > 0}
                  />

                  <div className="field">
                    <label className="flabel" htmlFor="domain-input">Public domain (optional)</label>
                    <input
                      id="domain-input"
                      className="input"
                      value={domainOverride}
                      onChange={(e) => setDomainOverride(e.target.value)}
                      placeholder={detectedDomain ?? "your-machine.your-tailnet.ts.net"}
                      disabled={mode === "loopback" || running}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <span className="hint">Overrides auto-detection. Leave empty to use the detected domain.</span>
                  </div>

                  <div className="field">
                    <span className="flabel" id="tunnel-label">Tunnel provider</span>
                    <div className="radio-group" role="radiogroup" aria-labelledby="tunnel-label">
                      <RadioCard name="tunnel" checked={tunnelProviderSel === "auto"} onChange={() => setTunnelProviderSel("auto")} title="Auto" disabled={mode === "loopback" || running} />
                      <RadioCard name="tunnel" checked={tunnelProviderSel === "tailscale"} onChange={() => setTunnelProviderSel("tailscale")} title="Tailscale Funnel" disabled={mode === "loopback" || running} />
                      <RadioCard name="tunnel" checked={tunnelProviderSel === "cloudflare"} onChange={() => setTunnelProviderSel("cloudflare")} title="Cloudflare Tunnel" disabled={mode === "loopback" || running} />
                      <RadioCard name="tunnel" checked={tunnelProviderSel === "devtunnel"} onChange={() => setTunnelProviderSel("devtunnel")} title="Azure devtunnel" disabled={mode === "loopback" || running} />
                    </div>
                    <span className="hint">Auto keeps your existing choice (Tailscale recommended).</span>
                  </div>

                  <div className="field">
                    <label className="flabel" htmlFor="region-input">Azure region (optional)</label>
                    <input
                      id="region-input"
                      className="input"
                      value={region}
                      onChange={(e) => setRegion(e.target.value)}
                      placeholder="westeurope"
                      disabled={running}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <span className="hint">Used only if a resource group must be created.</span>
                  </div>

                  <div>
                    <button
                      type="button"
                      className="acc-btn"
                      aria-expanded={stagesOpen}
                      aria-controls="stages-panel"
                      onClick={() => setStagesOpen((o) => !o)}
                    >
                      <span>Run specific stages (advanced)</span>
                      <span className="chev" aria-hidden="true">
                        <IconChevron size={17} />
                      </span>
                    </button>
                    <div id="stages-panel" className={`acc-panel${stagesOpen ? " open" : ""}`}>
                      <div className="acc-inner">
                        <div className="stage-checks">
                          {STAGE_IDS.map((id, i) => (
                            <label key={id} className="check">
                              <input
                                type="checkbox"
                                checked={selectedStages.includes(id)}
                                disabled={running}
                                onChange={(e) => toggleStage(id, e.target.checked)}
                              />
                              {STAGE_TITLES[i]}
                            </label>
                          ))}
                        </div>
                        <p className="hint" style={{ marginTop: 0 }}>
                          When any stage is ticked, only those stages run and the scope radios above are ignored.
                        </p>
                      </div>
                    </div>
                  </div>

                  {dryRun ? (
                    <div className="banner banner-info">
                      <span className="banner-ico">
                        <IconShield size={18} />
                      </span>
                      <div>
                        <strong>Preview mode</strong>
                        Detection runs live, but nothing on disk or in Azure will change.
                      </div>
                    </div>
                  ) : null}

                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={running}
                      onClick={() =>
                        void startRun(
                          deployRequest(),
                          scope === "verify" && selectedStages.length === 0
                            ? `verify${dryRun ? " --dry-run" : ""}`
                            : `${mode}${dryRun ? " --dry-run" : ""}${force ? " --force" : ""}`,
                        )
                      }
                    >
                      <IconPlay size={16} />
                      {running ? "Running…" : scope === "verify" && selectedStages.length === 0 ? "Run verification" : "Run setup"}
                    </button>
                    <button type="button" className="btn" disabled={!running} onClick={() => void stop()}>
                      <IconStop size={14} /> Stop
                    </button>
                  </div>
                </div>
              </Card>

              <Card title="Uninstall" className="ord-6">
                <div className="stack">
                  <p className="muted small" style={{ margin: 0 }}>
                    Removes the background service and turns the tunnel off. Your database and backups in{" "}
                    <code>~/.hermes365</code> are kept unless you purge; <code>~/.hermes</code> is never touched.
                  </p>
                  <SwitchRow
                    checked={purgeData}
                    onChange={setPurgeData}
                    label="Also delete ~/.hermes365 data"
                    sub="Database, backups, and tokens are deleted for good"
                    disabled={running}
                  />
                  <div>
                    <button type="button" className="btn btn-danger" ref={invokerRef} disabled={running} onClick={() => setConfirmUninstall(true)}>
                      <IconTrash size={16} /> Uninstall Hermes 365
                    </button>
                  </div>
                </div>
              </Card>
            </div>

            <div className="col">
              <Card title="Progress" className="ord-4">
                <div className="stack">
                  <div
                    className="progress-bar"
                    role="progressbar"
                    aria-label="Deployment progress"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(Math.min(1, Math.max(0, progressValue)) * 100)}
                  >
                    <div className="progress-fill" style={{ width: `${Math.min(1, Math.max(0, progressValue)) * 100}%` }} />
                  </div>
                  <ol className="stepper">
                    {STAGE_TITLES.map((title, i) => {
                      const s = stageStates[i];
                      const statusText =
                        s === "done" ? "Done" : s === "running" ? "Running" : s === "skipped" ? "Skipped" : "Pending";
                      return (
                        <li
                          key={title}
                          className={`step${s === "running" ? " is-running" : ""}${s === "done" ? " is-done" : ""}${s === "skipped" ? " is-skipped" : ""}`}
                          aria-current={s === "running" ? "step" : undefined}
                          aria-label={`${title}: ${statusText}`}
                        >
                          <div className="step-rail">
                            <div className="step-dot">
                              {s === "done" ? <IconCheck size={13} /> : s === "running" ? <span className="mini-spinner" aria-hidden="true" /> : i + 1}
                            </div>
                            {i < STAGE_TITLES.length - 1 ? <div className="step-connector" aria-hidden="true" /> : null}
                          </div>
                          <div className="step-body">
                            <span className="step-title">{title}</span>
                            <span
                              className={`badge ${s === "done" ? "badge-ok" : s === "running" ? "badge-brand" : "badge-muted"}`}
                            >
                              {statusText}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                  <div aria-live="polite">
                    {result ? (
                      result.code === 0 ? (
                        <div className="banner banner-ok">
                          <span className="banner-ico">
                            <SuccessIcon />
                          </span>
                          <div>
                            <strong>{result.uninstall ? "Uninstall finished" : "Finished successfully"}</strong>
                            {result.uninstall
                              ? "The service was removed. The repo folder and .env remain. Delete the folder to finish."
                              : dryRun
                                ? "That was a preview. Nothing changed. Turn off Dry run to execute for real."
                                : scope === "verify" && selectedStages.length === 0
                                  ? "All live checks passed (see output above)."
                                  : "One last manual step in full mode: upload apps/teams/hermes365-teams-app.zip in Teams (Apps → Manage your apps → Upload a custom app)."}
                          </div>
                        </div>
                      ) : (
                        <div className="banner banner-err" role="alert">
                          <span className="banner-ico">
                            <IconAlert size={20} />
                          </span>
                          <div>
                            <strong>{result.code === -2 ? "Run stopped" : `Run failed (exit ${result.code})`}</strong>
                            See the failing stage in the live output, fix it, then run again. Completed stages
                            are detected and skipped.
                          </div>
                        </div>
                      )
                    ) : null}
                  </div>
                </div>
              </Card>

              <Card
                title="Output"
               
               
                className="ord-5 card-grow"
                cardRef={consoleCardRef}
                right={
                  <span style={{ display: "inline-flex", gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={lines.length === 0}
                      onClick={() => void copyText(lines.join("\n"), setCopied, setCopyFailed)}
                    >
                      <IconCopy size={14} /> {copied ? "Copied" : copyFailed ? "Copy failed" : "Copy"}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={running} onClick={() => setLines([])}>
                      Clear
                    </button>
                  </span>
                }
              >
                <div
                  className="console"
                  ref={consoleRef}
                  role="log"
                  aria-live="off"
                  aria-label="Wizard output"
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    atBottomRef.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 24;
                  }}
                >
                  {lines.length === 0 ? (
                    <div className="console-empty">
                      <span>No output yet. Run setup to see the wizard work.</span>
                      <span>First time? Try a dry run. It changes nothing.</span>
                      <code>pnpm setup --dry-run</code>
                    </div>
                  ) : (
                    lines.map((ln, i) => <ConsoleLine key={i} line={ln} />)
                  )}
                </div>
                <p className="hint" style={{ marginBottom: 0 }}>
                  CLI equivalent: <code>pnpm setup</code> · Engine: <code>scripts/setup.mjs</code> · Guide:{" "}
                  <code>docs/setup-wizard.md</code>
                </p>
              </Card>
            </div>
          </main>
        )}

        {confirmUninstall ? (
          <div className="scrim" onClick={() => setConfirmUninstall(false)}>
            <div
              className="card modal"
              ref={modalRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="uninstall-title"
              aria-describedby="uninstall-desc"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="card-head">
                <h2 id="uninstall-title">Uninstall Hermes 365?</h2>
                <button type="button" className="btn btn-ghost btn-icon" aria-label="Close dialog" onClick={() => setConfirmUninstall(false)}>
                  <IconX size={17} />
                </button>
              </div>
              <p className="muted" id="uninstall-desc" style={{ marginTop: 0, lineHeight: 1.55 }}>
                This stops and removes the background service and turns off Tailscale Funnel
                {purgeData
                  ? ", and permanently deletes ~/.hermes365 (database, backups, tokens)"
                  : ". Your data in ~/.hermes365 is kept"}. Hermes itself (~/.hermes) is not modified.
              </p>
              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
                <button type="button" className="btn" ref={cancelRef} onClick={() => setConfirmUninstall(false)}>
                  Cancel
                </button>
                <button type="button" className="btn btn-danger-solid" onClick={doUninstall}>
                  <IconTrash size={15} /> Uninstall
                </button>
              </div>
            </div>
          </div>
        ) : null}

        <footer className="footer-note">
          Local-first: your agents, profiles, and memory stay on this machine. The raw Hermes gateway is never
          exposed. Only this service is, behind the tunnel, with your allowlist checked on every call.
        </footer>
      </div>
    </>
  );
}
