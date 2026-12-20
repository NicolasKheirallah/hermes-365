import { useCallback, useEffect, useState } from "react";
import {
  Badge,
  Button,
  Caption1,
  Input,
  makeStyles,
  Skeleton,
  SkeletonItem,
  Subtitle2,
  Text,
  tokens,
} from "@fluentui/react-components";
import {
  ArrowClockwiseRegular,
  ChatRegular,
  DatabaseRegular,
  DeleteRegular,
  PersonAddRegular,
  SendRegular,
  StopRegular,
} from "@fluentui/react-icons";
import type { HealthDetailed, ProjectContext } from "@hermes365/contracts";
import { EmptyState, PageHeader, type TeamsThemeMode } from "@hermes365/ui";
import { ApiError, type Hermes365ApiClient, type RedactedLogEntryDto, type SystemMetricsDto } from "../api/client.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "24px",
    padding: "24px clamp(16px, 4vw, 32px) 32px",
    maxWidth: "960px",
    "@media (min-width: 1600px)": {
      maxWidth: "none",
      paddingTop: "16px",
      gap: "20px",
    },
    margin: "0 auto",
  },
  section: {
    display: "flex",
    flexDirection: "column",
    gap: "10px",
  },
  dangerSection: {
    display: "flex",
    flexDirection: "column",
    gap: "10px",
    borderTop: `1px solid ${tokens.colorPaletteRedBorderActive}`,
    paddingTop: "16px",
  },
  dangerHeading: {
    color: tokens.colorPaletteRedForeground1,
  },
  dangerText: {
    color: tokens.colorPaletteRedForeground1,
  },
  list: {
    display: "flex",
    flexDirection: "column",
  },
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    padding: "8px 8px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    flexWrap: "wrap",
  },
  fieldLabel: {
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
  },
  formRow: {
    display: "flex",
    gap: "8px",
    flexWrap: "wrap",
    alignItems: "center",
    padding: "10px 10px",
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  banner: {
    padding: "10px 12px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteRedBackground1,
    border: `1px solid ${tokens.colorPaletteRedBorderActive}`,
    display: "flex",
    flexDirection: "column",
    gap: "4px",
  },
  bannerRow: {
    display: "flex",
    gap: "8px",
    alignItems: "center",
    flexWrap: "wrap",
  },
  actionBtn: {
    minHeight: "44px",
    ":disabled": { color: tokens.colorNeutralForeground3 },
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  mono: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: "12px",
    overflowWrap: "anywhere",
  },
  nums: {
    fontVariantNumeric: "tabular-nums",
  },
  // Metrics are data, not the editorial accent: mono tabular numerals in
  // the UI foreground (DESIGN.md reserves italic serif for Hermes's voice).
  metricNumeral: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: "13px",
    fontVariantNumeric: "tabular-nums",
    color: tokens.colorNeutralForeground1,
  },
  warningList: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
  },
  warningItem: {
    padding: "8px 12px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteYellowBackground1,
    border: `1px solid ${tokens.colorPaletteYellowBorderActive}`,
    color: tokens.colorPaletteYellowForeground1,
  },
  textInput: {
    minHeight: "44px",
    "& input": { minHeight: "44px" },
  },
  detailsSummary: {
    minHeight: "44px",
    lineHeight: "44px",
    cursor: "pointer",
  },
});

interface StatusMessage {
  kind: "success" | "error" | "info";
  headline: string;
  detail: string | null;
}

function humanizeUptime(uptimeMs: number): string {
  const safeMs = Math.max(0, uptimeMs);
  const totalMinutes = Math.floor(safeMs / 60_000);
  if (totalMinutes < 1) {
    return `${Math.floor(safeMs / 1_000)}s`;
  }
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

const METRICS_ALERT_LABELS: Record<string, string> = {
  db_integrity_failed: "Database integrity check failed",
  no_scheduled_backup: "No scheduled backup exists yet",
  stale_scheduled_backup: "Newest scheduled backup is over 48 hours old",
  dead_lettered_approvals: "Some approval deliveries need attention",
  kanban_watcher_failing: "Kanban watcher is failing on some boards",
};

function metricsAlertLabel(code: string): string {
  const known = METRICS_ALERT_LABELS[code];
  if (known) return known;
  const prettified = code.replace(/_/g, " ").trim();
  return prettified.charAt(0).toUpperCase() + prettified.slice(1);
}

export interface DiagnosticsViewProps {
  health: HealthDetailed | null;
  projects?: ProjectContext[];
  inTeams: boolean;
  themeMode: TeamsThemeMode;
  api: Hermes365ApiClient;
  onThemeModeChange: (mode: TeamsThemeMode) => void;
  density: "comfortable" | "compact";
  onDensityChange: (density: "comfortable" | "compact") => void;
  onRefresh: () => void;
}

export function DiagnosticsView({
  health,
  projects,
  inTeams,
  themeMode,
  api,
  onThemeModeChange,
  density,
  onDensityChange,
  onRefresh,
}: DiagnosticsViewProps) {
  const styles = useStyles();
  const [status, setStatus] = useState<StatusMessage | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [addingPrincipal, setAddingPrincipal] = useState(false);
  const [activeRuns, setActiveRuns] = useState<
    Array<{ runId: string; profileSlug: string; projectId: string | null; status: string; startedAt: string }>
  >([]);
  const [principals, setPrincipals] = useState<
    Array<{ entraOid: string; tenantId: string; displayName: string; email: string; role: string; createdAt: string }>
  >([]);
  const [newOid, setNewOid] = useState("");
  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState<"owner" | "collaborator" | "viewer">("collaborator");
  const [backups, setBackups] = useState<Array<{ file: string; bytes: number; modifiedAt: string }>>([]);
  const [backupsError, setBackupsError] = useState<{ headline: string; detail: string | null } | null>(null);
  const [confirmingDeletePrincipalOid, setConfirmingDeletePrincipalOid] = useState<string | null>(null);
  const [showAllBackups, setShowAllBackups] = useState(false);
  const [confirmRestoreFile, setConfirmRestoreFile] = useState<string | null>(null);
  const [runsLoaded, setRunsLoaded] = useState(false);
  const [principalsLoaded, setPrincipalsLoaded] = useState(false);
  const [backupsLoaded, setBackupsLoaded] = useState(false);
  const [confirmRestartService, setConfirmRestartService] = useState(false);
  const [confirmRestartGateway, setConfirmRestartGateway] = useState(false);
  const [restartingTarget, setRestartingTarget] = useState<"service" | "gateway" | null>(null);
  const [serviceLogs, setServiceLogs] = useState<RedactedLogEntryDto[]>([]);
  const [logLevelFilter, setLogLevelFilter] = useState<"warn" | "error" | "info">("warn");
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<SystemMetricsDto | null>(null);
  const [metricsLoaded, setMetricsLoaded] = useState(false);
  const [metricsForbidden, setMetricsForbidden] = useState(false);
  const [sendingActivity, setSendingActivity] = useState(false);
  const [runsError, setRunsError] = useState<{ headline: string; detail: string | null } | null>(null);
  const [principalsError, setPrincipalsError] = useState<{ headline: string; detail: string | null } | null>(null);
  const [metricsError, setMetricsError] = useState<{ headline: string; detail: string | null } | null>(null);
  const [peopleQuery, setPeopleQuery] = useState("");
  const [peopleResults, setPeopleResults] = useState<
    Array<{ id: string; displayName: string; mail: string; userPrincipalName: string }>
  >([]);
  const [peopleSearching, setPeopleSearching] = useState(false);
  const [peopleMsg, setPeopleMsg] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const [selectedPerson, setSelectedPerson] = useState<{ id: string; displayName: string; mail: string } | null>(null);
  const [hermesPanels, setHermesPanels] = useState<Record<string, string>>({});
  const [hermesBusy, setHermesBusy] = useState<string | null>(null);
  const loadHermesPanel = async (key: string, fn: () => Promise<{ stdout: string }>) => {
    setHermesBusy(key);
    try {
      const res = await fn();
      setHermesPanels((prev) => ({ ...prev, [key]: res.stdout || "(empty output)" }));
    } catch (err) {
      setHermesPanels((prev) => ({
        ...prev,
        [key]: `Unavailable: ${err instanceof Error ? err.message : "Hermes diagnostics did not respond."}`,
      }));
    } finally {
      setHermesBusy(null);
    }
  };

  const succeed = useCallback((headline: string) => {
    setStatus({ kind: "success", headline, detail: null });
  }, []);
  const fail = useCallback((headline: string, err: unknown, fallback: string) => {
    setStatus({ kind: "error", headline, detail: err instanceof Error ? err.message : fallback });
  }, []);

  const loadRuns = useCallback(() => {
    void api
      .listActiveRuns()
      .then((runs) => {
        setActiveRuns(runs);
        setRunsError(null);
      })
      .catch((e) => {
        setActiveRuns([]);
        setRunsError({
          headline: "We couldn't load active runs.",
          detail: e instanceof Error ? e.message : "Could not load active runs.",
        });
      })
      .finally(() => setRunsLoaded(true));
  }, [api]);

  const loadPrincipals = useCallback(() => {
    void api
      .listPrincipals()
      .then((list) => {
        setPrincipals(list);
        setPrincipalsError(null);
      })
      .catch((e) => {
        setPrincipals([]);
        setPrincipalsError({
          headline: "We couldn't load who has access.",
          detail: e instanceof Error ? e.message : "Could not load principals.",
        });
      })
      .finally(() => setPrincipalsLoaded(true));
  }, [api]);

  const loadMetrics = useCallback(() => {
    void api
      .getSystemMetrics()
      .then((data) => {
        setMetrics(data);
        setMetricsForbidden(false);
        setMetricsError(null);
      })
      .catch((e) => {
        setMetrics(null);
        if (e instanceof ApiError && e.status === 403) {
          setMetricsForbidden(true);
          setMetricsError(null);
        } else {
          setMetricsForbidden(false);
          setMetricsError({
            headline: "We couldn't load service metrics.",
            detail: e instanceof Error ? e.message : "Could not load service metrics.",
          });
        }
      })
      .finally(() => setMetricsLoaded(true));
  }, [api]);

  const loadBackups = useCallback(() => {
    void api
      .listBackups()
      .then((list) => {
        setBackups(list);
        setBackupsError(null);
      })
      .catch((e) => {
        // Never render a load failure as "No backups yet" (audit UI-4).
        setBackups([]);
        setBackupsError({
          headline: "We couldn't load backups.",
          detail: e instanceof Error ? e.message : "Could not load backups.",
        });
      })
      .finally(() => setBackupsLoaded(true));
  }, [api]);

  const loadServiceLogs = useCallback(
    (level: "warn" | "error" | "info" = logLevelFilter) => {
      setLogsLoading(true);
      setLogsError(null);
      api
        .getSystemLogs({ level, limit: 50 })
        .then((res) => setServiceLogs(res.logs ?? []))
        .catch((err) => {
          setServiceLogs([]);
          setLogsError(err instanceof Error ? err.message : "Could not load service logs.");
        })
        .finally(() => setLogsLoading(false));
    },
    [api, logLevelFilter],
  );

  const handleRestartService = async () => {
    setConfirmRestartService(false);
    setRestartingTarget("service");
    try {
      const res = await api.restartIntegrationService();
      succeed(res.message || "Integration service restart requested.");
    } catch (err) {
      fail("We couldn't restart the integration service.", err, "Restart failed");
    } finally {
      setRestartingTarget(null);
    }
  };

  const handleRestartGateway = async () => {
    setConfirmRestartGateway(false);
    setRestartingTarget("gateway");
    try {
      await api.restartHermesGateway();
      succeed("Hermes gateway restart completed.");
      onRefresh();
    } catch (err) {
      fail("We couldn't restart the Hermes gateway.", err, "Gateway restart failed");
    } finally {
      setRestartingTarget(null);
    }
  };

  // Move focus into the two-step confirm clusters when they open (the
  // trigger buttons unmount, which would otherwise drop focus to <body>).
  useEffect(() => {
    if (confirmRestoreFile) {
      document.getElementById(`confirm-restore-${confirmRestoreFile}`)?.focus();
    }
  }, [confirmRestoreFile]);

  useEffect(() => {
    if (confirmingDeletePrincipalOid) {
      document.getElementById(`confirm-delete-principal-${confirmingDeletePrincipalOid}`)?.focus();
    }
  }, [confirmingDeletePrincipalOid]);

  const loadOps = useCallback(() => {
    loadRuns();
    loadPrincipals();
    loadMetrics();
    loadBackups();
  }, [loadRuns, loadPrincipals, loadMetrics, loadBackups]);

  useEffect(() => {
    loadOps();
  }, [loadOps]);

  const scopedBanner = (err: { headline: string; detail: string | null } | null, retry: () => void) =>
    err ? (
      <div role="alert" className={styles.banner} style={{ marginBottom: "10px" }}>
        <div className={styles.bannerRow}>
          <Text size={300} style={{ color: tokens.colorPaletteRedForeground1 }}>
            {err.headline}
          </Text>
          <Button size="small" appearance="secondary" className={styles.actionBtn} onClick={retry}>
            Retry
          </Button>
        </div>
        {err.detail && (
          <details>
            <summary className={styles.detailsSummary}>Details</summary>
            <Caption1 className={`${styles.mono} ${styles.subtle}`}>{err.detail}</Caption1>
          </details>
        )}
      </div>
    ) : null;

  const searchPeople = () => {
    const q = peopleQuery.trim();
    if (q.length < 2 || peopleSearching) return;
    setPeopleSearching(true);
    setPeopleMsg(null);
    void api
      .searchUsers(q)
      .then((users) => {
        setPeopleResults(users);
        if (users.length === 0) setPeopleMsg({ kind: "info", text: `No people matched “${q}”.` });
      })
      .catch((e) => {
        setPeopleResults([]);
        setPeopleMsg({
          kind: "error",
          text:
            e instanceof ApiError && (e.status === 401 || e.status === 403)
              ? "People search needs Microsoft 365 user-read permission. You can paste the object ID below instead."
              : "People search failed. You can paste the object ID below instead.",
        });
      })
      .finally(() => setPeopleSearching(false));
  };

  const capabilities: Array<[string, string | null, boolean]> = health
    ? [
        ["Gateway Reachable", null, health.hermes.gatewayReachable],
        ["Runs API (/v1/runs)", null, health.hermes.runsApi],
        ["A separate space per profile", "Profile Multiplexing (/p/{profile})", health.hermes.profileMultiplexing],
        ["Room Grants (/v1/room-members)", null, health.hermes.roomGrants],
        ["Native Kanban CLI", null, health.hermes.kanbanCli],
        ["Native Projects CLI", null, health.hermes.projectsCli],
        ["Scheduled Jobs API", null, health.hermes.jobsApi],
        ["hermes-teammates Plugin", null, health.hermes.teammatesPlugin],
      ]
    : [];

  const tokenProvenance = health?.tokenUsage?.provenance;

  const metricsTokenUsageLabel =
    (metrics?.tokenUsage.provenance === "measured" || metrics?.tokenUsage.provenance === "estimated") &&
    metrics.tokenUsage.inputTokens !== undefined &&
    metrics.tokenUsage.outputTokens !== undefined &&
    metrics.tokenUsage.totalTokens !== undefined
      ? `${metrics.tokenUsage.inputTokens.toLocaleString()} in · ${metrics.tokenUsage.outputTokens.toLocaleString()} out · ${metrics.tokenUsage.totalTokens.toLocaleString()} total${metrics.tokenUsage.cacheReadTokens ? ` · ${metrics.tokenUsage.cacheReadTokens.toLocaleString()} cache-read` : ""}${metrics.tokenUsage.cacheWriteTokens ? ` · ${metrics.tokenUsage.cacheWriteTokens.toLocaleString()} cache-write` : ""}${metrics.tokenUsage.reasoningTokens ? ` · ${metrics.tokenUsage.reasoningTokens.toLocaleString()} reasoning` : ""} (${metrics.tokenUsage.runsObserved} run(s) observed, ${metrics.tokenUsage.provenance})`
      : null;

  const loadingBlock = (label: string, height = "48px") => (
    <div role="status" aria-label={label} style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      {[0, 1].map((n) => (
        <Skeleton key={`${label}-skeleton-${n}`} aria-hidden="true">
          <SkeletonItem style={{ height, width: "100%" }} />
        </Skeleton>
      ))}
      <Caption1 className={styles.subtle}>{label}…</Caption1>
    </div>
  );

  const handleBackup = async () => {
    setBackingUp(true);
    setStatus(null);
    try {
      const res = await api.triggerBackup();
      succeed(`Snapshot saved to ${res.backupPath}`);
      loadOps();
    } catch (err) {
      fail("We couldn't create that backup.", err, "Backup failed");
    } finally {
      setBackingUp(false);
    }
  };

  const handleProactiveTest = async () => {
    setStatus(null);
    try {
      const res = await api.testProactivePing();
      succeed(`Proactive ping delivered to conversation ${res.conversationId.slice(0, 16)}...`);
    } catch (err) {
      fail("We couldn't send that test ping.", err, "Proactive ping failed");
    }
  };

  const handleActivityTest = async () => {
    if (sendingActivity) return;
    setSendingActivity(true);
    setStatus(null);
    try {
      await api.sendTeamsActivityNotification({
        topicValue: "hermes365-test",
        previewText: "Hermes 365 activity notifications are working.",
        webUrl: `${window.location.origin}/app/`,
      });
      succeed("Test activity notification sent.");
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setStatus({
          kind: "info",
          headline: "Test activity notifications are available to workspace owners only.",
          detail: null,
        });
      } else {
        fail("We couldn't send that test activity notification.", err, "Activity notification failed");
      }
    } finally {
      setSendingActivity(false);
    }
  };

  const handleAddPrincipal = async () => {
    if (!newOid.trim() || addingPrincipal) return;
    setAddingPrincipal(true);
    setStatus(null);
    try {
      await api.upsertPrincipal({
        entraOid: newOid.trim(),
        displayName: newName.trim(),
        email: "",
        role: newRole,
      });
      setNewOid("");
      setNewName("");
      succeed("Principal access updated.");
      loadOps();
    } catch (err) {
      fail("We couldn't add that person.", err, "Failed to add principal");
    } finally {
      setAddingPrincipal(false);
    }
  };

  const refreshAll = () => {
    onRefresh();
    loadOps();
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Settings & Diagnostics"
        titleAccent="Diagnostics"
        subtitle="Active executions, RBAC principals, proactive delivery checks, and Hermes capabilities."
        actions={
          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
            <Button
              appearance="outline"
              size="small"
              className={styles.actionBtn}
              icon={<ChatRegular />}
              title="Sends a proactive Teams chat message from the Hermes 365 bot"
              onClick={() => void handleProactiveTest()}
            >
              Test Teams chat ping
            </Button>
            <Button
              appearance="outline"
              size="small"
              className={styles.actionBtn}
              icon={<SendRegular />}
              disabled={sendingActivity}
              title="Sends a Microsoft Teams activity-feed notification"
              onClick={() => void handleActivityTest()}
            >
              Send test activity notification
            </Button>
            <Button
              appearance="outline"
              size="small"
              className={styles.actionBtn}
              icon={<DatabaseRegular />}
              disabled={backingUp}
              onClick={() => void handleBackup()}
            >
              {backingUp ? "Backing up..." : "Backup SQLite"}
            </Button>
            <Button
              appearance="primary"
              size="small"
              className={styles.actionBtn}
              icon={<ArrowClockwiseRegular />}
              onClick={refreshAll}
            >
              Refresh
            </Button>
          </div>
        }
      />

      {status?.kind === "error" && (
        <div role="alert" className={styles.banner}>
          <div className={styles.bannerRow}>
            <Text size={300} style={{ color: tokens.colorPaletteRedForeground1 }}>
              {status.headline}
            </Text>
            <Button size="small" appearance="secondary" className={styles.actionBtn} onClick={refreshAll}>
              Retry
            </Button>
          </div>
          {status.detail && (
            <details>
              <summary className={styles.detailsSummary}>Details</summary>
              <Caption1 className={`${styles.mono} ${styles.subtle}`}>{status.detail}</Caption1>
            </details>
          )}
        </div>
      )}
      {status?.kind === "success" && (
        <Caption1 role="status" style={{ color: tokens.colorBrandForeground1 }}>
          {status.headline}
        </Caption1>
      )}
      {status?.kind === "info" && (
        <Caption1 className={styles.subtle} role="status">
          {status.headline}
        </Caption1>
      )}

      {!inTeams && (
        <section className={styles.section}>
          <Subtitle2 as="h2">Appearance</Subtitle2>
          <Caption1 className={styles.subtle}>Synced automatically when running inside Microsoft Teams.</Caption1>
          <Caption1 className={styles.subtle}>Theme</Caption1>
          {/* biome-ignore lint/a11y/useSemanticElements: toggle-button group; fieldset/legend would be form semantics, not a toolbar group */}
          <div role="group" aria-label="Theme" style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {(["default", "dark", "contrast"] as TeamsThemeMode[]).map((mode) => (
              <Button
                key={mode}
                size="small"
                className={styles.actionBtn}
                aria-pressed={themeMode === mode}
                appearance={themeMode === mode ? "primary" : "secondary"}
                onClick={() => onThemeModeChange(mode)}
              >
                {mode === "default" ? "Light" : mode === "dark" ? "Dark" : "High Contrast"}
              </Button>
            ))}
          </div>
          <Caption1 className={styles.subtle}>Density</Caption1>
          {/* biome-ignore lint/a11y/useSemanticElements: toggle-button group; fieldset/legend would be form semantics, not a toolbar group */}
          <div role="group" aria-label="Density" style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <Button
              size="small"
              className={styles.actionBtn}
              aria-pressed={density === "comfortable"}
              appearance={density === "comfortable" ? "primary" : "secondary"}
              onClick={() => onDensityChange("comfortable")}
            >
              Comfortable
            </Button>
            <Button
              size="small"
              className={styles.actionBtn}
              aria-pressed={density === "compact"}
              appearance={density === "compact" ? "primary" : "secondary"}
              onClick={() => onDensityChange("compact")}
            >
              Compact
            </Button>
          </div>
          <Caption1 className={styles.subtle}>Compact reduces interface density across all views.</Caption1>
        </section>
      )}

      <section className={styles.section}>
        <Subtitle2 as="h2">Active executions ({activeRuns.length})</Subtitle2>
        {scopedBanner(runsError, loadRuns)}
        {!runsLoaded ? (
          loadingBlock("Loading active runs")
        ) : activeRuns.length === 0 && !runsError ? (
          <Caption1 className={styles.subtle}>
            No agent runs currently executing. Runs you start from a conversation or the Kanban board appear here while
            they work.
          </Caption1>
        ) : (
          <div className={styles.list}>
            {activeRuns.map((r) => (
              <div key={r.runId} className={styles.row}>
                <div>
                  <Text weight="medium" size={300}>
                    {r.profileSlug}
                  </Text>
                  <Caption1 className={`${styles.mono} ${styles.subtle} ${styles.nums}`} block>
                    {r.runId} · Started {new Date(r.startedAt).toLocaleTimeString()}
                  </Caption1>
                </div>
                <Button
                  size="small"
                  appearance="secondary"
                  className={styles.actionBtn}
                  icon={<StopRegular />}
                  aria-label={`Stop run ${r.runId} on ${r.profileSlug}`}
                  onClick={() =>
                    void api
                      .stopRun(r.runId, r.profileSlug)
                      .then(loadOps)
                      .catch((e) => fail("We couldn't stop that run.", e, "Could not stop run."))
                  }
                >
                  Stop
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className={styles.section}>
        <Subtitle2 as="h2">Who can access Hermes 365</Subtitle2>
        {scopedBanner(principalsError, loadPrincipals)}
        <Caption1 className={styles.subtle}>
          Authorized principals (RBAC) for this workspace. Only people listed here can sign in and act.
        </Caption1>
        <div
          style={{
            display: "flex",
            gap: "8px",
            flexWrap: "wrap",
            alignItems: "center",
            opacity: principalsError ? 0.55 : undefined,
          }}
        >
          <Input
            className={styles.textInput}
            style={{ flex: "1 1 220px", minWidth: 0 }}
            aria-label="Search people by name or email"
            disabled={!!principalsError}
            placeholder="Search people by name or email…"
            value={peopleQuery}
            onChange={(_ev, d) => setPeopleQuery(d.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                searchPeople();
              }
            }}
          />
          <Button
            size="small"
            appearance="secondary"
            className={styles.actionBtn}
            disabled={peopleSearching || peopleQuery.trim().length < 2 || !!principalsError}
            onClick={() => searchPeople()}
          >
            {peopleSearching ? "Searching…" : "Search"}
          </Button>
        </div>
        {selectedPerson && (
          <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
            <Caption1 role="status">
              Selected: <Text weight="semibold">{selectedPerson.displayName}</Text> (
              {selectedPerson.mail || selectedPerson.id})
            </Caption1>
            <Button
              size="small"
              appearance="subtle"
              className={styles.actionBtn}
              onClick={() => {
                setSelectedPerson(null);
                setNewOid("");
                setNewName("");
              }}
            >
              Clear
            </Button>
          </div>
        )}
        {peopleResults.length > 0 && (
          <div className={styles.list}>
            {peopleResults.map((u) => (
              <div key={u.id} className={styles.row}>
                <div style={{ minWidth: 0 }}>
                  <Text weight="medium" size={300}>
                    {u.displayName || u.id}
                  </Text>
                  <Caption1 className={`${styles.mono} ${styles.subtle}`} block>
                    {u.mail || u.userPrincipalName}
                  </Caption1>
                </div>
                <Button
                  size="small"
                  appearance="secondary"
                  className={styles.actionBtn}
                  aria-label={`Select ${u.displayName || u.mail || u.id}`}
                  onClick={() => {
                    setSelectedPerson({ id: u.id, displayName: u.displayName, mail: u.mail || u.userPrincipalName });
                    setNewOid(u.id);
                    setNewName(u.displayName);
                    setPeopleResults([]);
                    setPeopleMsg(null);
                  }}
                >
                  Select
                </Button>
              </div>
            ))}
          </div>
        )}
        {peopleMsg && (
          <Caption1
            role={peopleMsg.kind === "error" ? "alert" : "status"}
            style={
              peopleMsg.kind === "error"
                ? { color: tokens.colorPaletteRedForeground1 }
                : { color: tokens.colorNeutralForeground3 }
            }
          >
            {peopleMsg.text}
          </Caption1>
        )}
        <details>
          <summary className={styles.detailsSummary}>Enter object ID manually</summary>
          <label htmlFor="diag-manual-oid" className={styles.fieldLabel} style={{ display: "block", marginTop: "8px" }}>
            Entra object ID (OID)
          </label>
          <Input
            id="diag-manual-oid"
            className={styles.textInput}
            style={{ width: "100%", minWidth: 0, marginTop: "4px" }}
            aria-label="Entra object ID for this person"
            placeholder="Entra object ID (OID)…"
            value={newOid}
            onChange={(_ev, d) => setNewOid(d.value)}
          />
        </details>
        <div className={styles.formRow}>
          <label htmlFor="diag-display-name" className={styles.fieldLabel}>
            Display name
          </label>
          <Input
            id="diag-display-name"
            className={styles.textInput}
            style={{ flex: "1 1 160px", minWidth: 0 }}
            aria-label="Display name"
            placeholder="Display name"
            value={newName}
            onChange={(_ev, d) => setNewName(d.value)}
          />
          {/* biome-ignore lint/a11y/useSemanticElements: toggle-button group; fieldset/legend would be form semantics, not a toolbar group */}
          <div role="group" aria-label="Access level" style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
            {(["owner", "collaborator", "viewer"] as const).map((r) => (
              <Button
                key={r}
                size="small"
                className={styles.actionBtn}
                aria-pressed={newRole === r}
                appearance={newRole === r ? "primary" : "outline"}
                onClick={() => setNewRole(r)}
              >
                {r.charAt(0).toUpperCase() + r.slice(1)}
              </Button>
            ))}
          </div>
          <Button
            size="small"
            appearance="primary"
            className={styles.actionBtn}
            icon={<PersonAddRegular />}
            disabled={addingPrincipal || !newOid.trim()}
            onClick={() => void handleAddPrincipal()}
          >
            Add
          </Button>
        </div>
        {!principalsLoaded ? (
          loadingBlock("Loading who has access")
        ) : principals.length === 0 && !principalsError ? (
          <Caption1 className={styles.subtle}>
            No one is listed yet. Search for a person above to grant access.
          </Caption1>
        ) : (
          <div className={styles.list}>
            {principals.map((p) => (
              <div key={p.entraOid} className={styles.row}>
                <div>
                  <Text weight="medium" size={300}>
                    {p.displayName || p.entraOid}
                  </Text>
                  <Caption1 className={`${styles.mono} ${styles.subtle}`} block>
                    {p.entraOid}
                  </Caption1>
                </div>
                <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                  <Badge appearance="tint" size="small">
                    {p.role}
                  </Badge>
                  {confirmingDeletePrincipalOid === p.entraOid ? (
                    <>
                      <Caption1 className={styles.dangerText} role="status">
                        Remove {p.displayName || p.entraOid}? They will lose access immediately.
                      </Caption1>
                      <Button
                        size="small"
                        appearance="primary"
                        className={styles.actionBtn}
                        id={`confirm-delete-principal-${p.entraOid}`}
                        aria-label={`Confirm remove ${p.displayName || p.entraOid}`}
                        onClick={() => {
                          setConfirmingDeletePrincipalOid(null);
                          void api
                            .deletePrincipal(p.entraOid)
                            .then(loadOps)
                            .catch((e) => fail("We couldn't remove that person.", e, "Could not remove principal."));
                        }}
                      >
                        Confirm remove
                      </Button>
                      <Button
                        size="small"
                        appearance="subtle"
                        className={styles.actionBtn}
                        onClick={() => {
                          setConfirmingDeletePrincipalOid(null);
                          window.setTimeout(() => {
                            document.getElementById(`delete-principal-${p.entraOid}`)?.focus();
                          }, 0);
                        }}
                      >
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="small"
                      appearance="subtle"
                      className={styles.actionBtn}
                      id={`delete-principal-${p.entraOid}`}
                      icon={<DeleteRegular />}
                      aria-label={`Remove ${p.displayName || p.entraOid}`}
                      onClick={() => setConfirmingDeletePrincipalOid(p.entraOid)}
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className={styles.section}>
        <Subtitle2 as="h2">Hermes capabilities</Subtitle2>
        {!health ? (
          <Caption1 className={styles.subtle} role="status">
            Diagnostics unavailable. The Hermes gateway didn't report health. Choose Refresh to try again.
          </Caption1>
        ) : (
          <div className={styles.list}>
            {capabilities.map(([label, techLabel, supported]) => (
              <div key={label} className={styles.row}>
                <div>
                  <Text size={300}>{label}</Text>
                  {techLabel && (
                    <Caption1 className={`${styles.mono} ${styles.subtle}`} block>
                      {techLabel}
                    </Caption1>
                  )}
                </div>
                <Badge appearance="tint" color={supported ? "success" : "subtle"} size="small">
                  {supported ? "Available" : "Disabled"}
                </Badge>
              </div>
            ))}
            <div className={styles.row}>
              <Text size={300}>Token Usage</Text>
              {health?.tokenUsage && tokenProvenance === "measured" ? (
                <Caption1 className={`${styles.mono} ${styles.nums}`}>
                  {health.tokenUsage.totalTokens.toLocaleString()} total
                  {health.tokenUsage.cacheReadTokens
                    ? ` · ${health.tokenUsage.cacheReadTokens.toLocaleString()} cache-read`
                    : ""}
                  {health.tokenUsage.cacheWriteTokens
                    ? ` · ${health.tokenUsage.cacheWriteTokens.toLocaleString()} cache-write`
                    : ""}
                  {health.tokenUsage.reasoningTokens
                    ? ` · ${health.tokenUsage.reasoningTokens.toLocaleString()} reasoning`
                    : ""}
                  {health.tokenUsage.estimatedCostUsd != null && health.tokenUsage.costProvenance === "estimated"
                    ? ` · ~$${health.tokenUsage.estimatedCostUsd >= 0.01 ? health.tokenUsage.estimatedCostUsd.toFixed(2) : health.tokenUsage.estimatedCostUsd.toFixed(4)} est.`
                    : ""}
                  {health.tokenUsage.unpricedCacheRuns
                    ? ` · cache unpriced in ${health.tokenUsage.unpricedCacheRuns} run(s)`
                    : ""}
                  {health.tokenUsage.unpricedRuns ? ` · ${health.tokenUsage.unpricedRuns} run(s) unpriced` : ""} (
                  {health.tokenUsage.runsObserved} run(s) observed, measured)
                </Caption1>
              ) : health?.tokenUsage && tokenProvenance === "estimated" ? (
                <Caption1 className={`${styles.mono} ${styles.nums}`}>
                  {health.tokenUsage.totalTokens.toLocaleString()} total ({health.tokenUsage.runsObserved} run(s)
                  observed, estimated)
                </Caption1>
              ) : (
                <Badge appearance="tint" size="small">
                  Unavailable
                </Badge>
              )}
            </div>
            {health?.dbIntegrity && (
              <div className={styles.row}>
                <Text size={300}>Database Integrity</Text>
                {health.dbIntegrity.ok ? (
                  <Caption1 className={`${styles.mono} ${styles.nums}`}>
                    OK (checked {new Date(health.dbIntegrity.checkedAt).toLocaleString()})
                  </Caption1>
                ) : (
                  <Badge appearance="tint" color="danger" size="small">
                    Degraded · {health.dbIntegrity.issueCount} issue(s)
                  </Badge>
                )}
              </div>
            )}
            {(tokenProvenance === "measured" || tokenProvenance === "estimated") &&
              health?.tokenUsage?.byProfile &&
              Object.entries(health.tokenUsage.byProfile)
                .sort((a, b) => b[1].totalTokens - a[1].totalTokens)
                .slice(0, 5)
                .map(([slug, v]) => (
                  <div key={slug} className={styles.row}>
                    <Text size={300}>{slug}</Text>
                    <Caption1 className={`${styles.mono} ${styles.nums}`}>
                      {v.totalTokens.toLocaleString()} total · {v.runs} run(s)
                      {tokenProvenance === "measured" || tokenProvenance === "estimated" ? ` · ${tokenProvenance}` : ""}
                    </Caption1>
                  </div>
                ))}
            {(tokenProvenance === "measured" || tokenProvenance === "estimated") &&
              health?.tokenUsage?.byProject &&
              Object.entries(health.tokenUsage.byProject)
                .sort((a, b) => b[1].totalTokens - a[1].totalTokens)
                .slice(0, 5)
                .map(([projectId, v]) => (
                  <div key={projectId} className={styles.row}>
                    <Text size={300}>
                      {projectId === "(unattributed)"
                        ? "(unattributed)"
                        : (projects?.find((p) => p.id === projectId)?.name ?? projectId)}
                    </Text>
                    <Caption1 className={`${styles.mono} ${styles.nums}`}>
                      {v.totalTokens.toLocaleString()} total · {v.runs} run(s)
                      {tokenProvenance === "measured" || tokenProvenance === "estimated" ? ` · ${tokenProvenance}` : ""}
                    </Caption1>
                  </div>
                ))}
            {health?.tokenUsage?.byModel &&
              Object.entries(health.tokenUsage.byModel)
                .sort((a, b) => b[1].totalTokens - a[1].totalTokens)
                .slice(0, 5)
                .map(([model, v]) => (
                  <div key={model} className={styles.row}>
                    <Text size={300}>{model}</Text>
                    <Caption1 className={`${styles.mono} ${styles.nums}`}>
                      {v.totalTokens.toLocaleString()} total · {v.runs} run(s)
                      {tokenProvenance === "measured" || tokenProvenance === "estimated" ? ` · ${tokenProvenance}` : ""}
                    </Caption1>
                  </div>
                ))}
            {metrics?.tokenUsageRecent && metrics.tokenUsageRecent.length > 0 && (
              <>
                <Caption1 className={styles.subtle}>Most recent measured runs</Caption1>
                {metrics.tokenUsageRecent.slice(0, 5).map((r) => (
                  <div key={r.runId} className={styles.row}>
                    <Text size={300}>
                      {r.profileSlug} · {r.model ?? "(unknown model)"}
                    </Text>
                    <Caption1 className={`${styles.mono} ${styles.nums}`}>
                      {r.totalTokens.toLocaleString()} total · {new Date(r.recordedAt).toLocaleString()} · measured
                    </Caption1>
                  </div>
                ))}
              </>
            )}
            {health?.tokenUsage?.note && <Caption1 className={styles.subtle}>{health.tokenUsage.note}</Caption1>}
          </div>
        )}
      </section>

      <section className={styles.section}>
        <Subtitle2 as="h2">Service metrics</Subtitle2>
        {scopedBanner(metricsError, loadMetrics)}
        {!metricsLoaded ? (
          loadingBlock("Loading service metrics")
        ) : metricsForbidden ? (
          <Caption1 className={styles.subtle}>Service metrics are visible to workspace owners only.</Caption1>
        ) : !metrics ? (
          <Caption1 className={styles.subtle}>Service metrics unavailable.</Caption1>
        ) : (
          <>
            <div className={styles.list}>
              <div className={styles.row}>
                <Text size={300}>Uptime</Text>
                <Caption1 className={styles.metricNumeral}>{humanizeUptime(metrics.uptimeMs)}</Caption1>
              </div>
              <div className={styles.row}>
                <Text size={300}>Active runs</Text>
                <Caption1 className={styles.metricNumeral}>{metrics.activeRuns}</Caption1>
              </div>
              <div className={styles.row}>
                <Text size={300}>Pending approvals</Text>
                <Caption1 className={styles.metricNumeral}>{metrics.pendingApprovals}</Caption1>
              </div>
              <div className={styles.row}>
                <Text size={300}>Pending delivery intents</Text>
                <Caption1 className={styles.metricNumeral}>{metrics.pendingDeliveryIntents}</Caption1>
              </div>
              <div className={styles.row}>
                <div>
                  <Text size={300}>Scheduled backups</Text>
                  <Caption1 className={`${styles.mono} ${styles.subtle} ${styles.nums}`} block>
                    {metrics.preRestoreSnapshotCount} pre-restore snapshot(s) · {metrics.backupCount} backup(s) total
                  </Caption1>
                </div>
                <Caption1 className={styles.metricNumeral}>{metrics.scheduledBackupCount}</Caption1>
              </div>
              <div className={styles.row}>
                <Text size={300}>Dead-lettered approvals</Text>
                <Caption1 className={styles.metricNumeral}>{metrics.deadLetteredApprovals}</Caption1>
              </div>
              <div className={styles.row}>
                <div>
                  <Text size={300}>Kanban watcher</Text>
                  {metrics.kanbanWatcherFailingBoards.length > 0 && (
                    <Caption1 className={`${styles.mono} ${styles.subtle}`} block>
                      Failing boards: {metrics.kanbanWatcherFailingBoards.join(", ")}
                    </Caption1>
                  )}
                </div>
                {metrics.kanbanWatchesAlive === null ? (
                  <Caption1 className={styles.subtle}>Not running</Caption1>
                ) : (
                  <Caption1 className={styles.metricNumeral}>{metrics.kanbanWatchesAlive} alive</Caption1>
                )}
              </div>
              <div className={styles.row}>
                <Text size={300}>Token usage</Text>
                {metricsTokenUsageLabel ? (
                  <Caption1 className={styles.metricNumeral}>{metricsTokenUsageLabel}</Caption1>
                ) : (
                  <Caption1 className={styles.subtle}>Unavailable</Caption1>
                )}
              </div>
            </div>
            {metrics.alerts.length === 0 ? (
              <Caption1 className={styles.subtle}>No alerts</Caption1>
            ) : (
              <div className={styles.warningList}>
                {metrics.alerts.map((alert) => (
                  <div key={alert} className={styles.warningItem}>
                    <Text size={300}>{metricsAlertLabel(alert)}</Text>
                  </div>
                ))}
              </div>
            )}
            <Caption1 className={`${styles.mono} ${styles.subtle} ${styles.nums}`}>
              Checked {new Date(metrics.checkedAt).toLocaleString()}
            </Caption1>
          </>
        )}
      </section>

      <section className={styles.section} aria-label="Hermes diagnostics">
        <Subtitle2 as="h2">Hermes diagnostics</Subtitle2>
        <Caption1 className={styles.subtle}>
          Views straight from the local Hermes install (owner only). Panels load on demand; everything is read-only
          except Gateway readiness, which ensures the gateway is running and may start it if stopped.
        </Caption1>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <Button
            size="small"
            appearance="secondary"
            className={styles.actionBtn}
            disabled={hermesBusy !== null}
            onClick={() =>
              void loadHermesPanel("ensure", async () => {
                const r = await api.hermesGatewayEnsure();
                return { stdout: `ready=${String(r.ready)} (exit ${r.exitCode})\n${r.stdout}` };
              })
            }
          >
            Gateway readiness (may start it)
          </Button>
          <Button
            size="small"
            appearance="secondary"
            className={styles.actionBtn}
            disabled={hermesBusy !== null}
            onClick={() => void loadHermesPanel("status", () => api.hermesStatus())}
          >
            Hermes status
          </Button>
          <Button
            size="small"
            appearance="secondary"
            className={styles.actionBtn}
            disabled={hermesBusy !== null}
            onClick={() => void loadHermesPanel("doctor", () => api.hermesDoctor())}
          >
            Doctor
          </Button>
          <Button
            size="small"
            appearance="secondary"
            className={styles.actionBtn}
            disabled={hermesBusy !== null}
            onClick={() =>
              void loadHermesPanel("usage", async () => {
                const r = await api.hermesUsage();
                return { stdout: r.raw || "(no output)" };
              })
            }
          >
            Provider quota
          </Button>
          <Button
            size="small"
            appearance="secondary"
            className={styles.actionBtn}
            disabled={hermesBusy !== null}
            onClick={() => void loadHermesPanel("logs", () => api.hermesLogs({ lines: 100 }))}
          >
            Agent logs (latest 100)
          </Button>
          <Button
            size="small"
            appearance="secondary"
            className={styles.actionBtn}
            disabled={hermesBusy !== null}
            onClick={() => void loadHermesPanel("monitoring", () => api.hermesMonitoring())}
          >
            Monitoring
          </Button>
          <Button
            size="small"
            appearance="secondary"
            className={styles.actionBtn}
            disabled={hermesBusy !== null}
            onClick={() => void loadHermesPanel("plugins", () => api.hermesPlugins())}
          >
            Plugins
          </Button>
          <Button
            size="small"
            appearance="secondary"
            className={styles.actionBtn}
            disabled={hermesBusy !== null}
            onClick={() => void loadHermesPanel("gateway-status", () => api.hermesGatewayStatus())}
          >
            Gateway status
          </Button>
          <Button
            size="small"
            appearance="secondary"
            className={styles.actionBtn}
            disabled={hermesBusy !== null}
            onClick={() => void loadHermesPanel("insights", () => api.hermesInsights({ days: 30 }))}
          >
            Usage insights (30d)
          </Button>
        </div>
        {hermesBusy && (
          <Caption1 role="status" className={styles.subtle}>
            Loading Hermes diagnostics…
          </Caption1>
        )}
        {Object.entries(hermesPanels).map(([key, body]) => (
          <div key={key}>
            <Text weight="semibold" size={300}>
              {key}
            </Text>
            <section
              aria-label={`${key} output`}
              style={{
                margin: "6px 0 0",
                padding: "10px 12px",
                border: `1px solid ${tokens.colorNeutralStroke2}`,
                borderRadius: tokens.borderRadiusMedium,
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                fontSize: "12px",
                lineHeight: 1.5,
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                maxHeight: "360px",
                overflow: "auto",
              }}
            >
              {body}
            </section>
          </div>
        ))}
      </section>

      <section className={styles.dangerSection} aria-label="Backups and restore">
        <Subtitle2 as="h2" className={styles.dangerHeading}>
          Backups &amp; restore
        </Subtitle2>
        <Caption1 className={styles.subtle}>
          Database backups (restore stages the file; restart the service to apply. The pre-restore database is kept as a
          snapshot):
        </Caption1>
        <Caption1 className={styles.dangerText}>
          Restoring replaces the active database after the service restarts. Take a fresh Backup SQLite first if you're
          unsure.
        </Caption1>
        {scopedBanner(backupsError, loadBackups)}
        {!backupsLoaded ? (
          loadingBlock("Loading backups", "40px")
        ) : backups.length === 0 && backupsError ? (
          <EmptyState
            variant="error"
            icon={<DatabaseRegular />}
            title="Backup list unavailable"
            description="Use Retry above; this does not mean no backups exist."
          />
        ) : backups.length === 0 ? (
          <Caption1 className={styles.subtle}>
            No backups yet. Choose Backup SQLite above to create the first snapshot.
          </Caption1>
        ) : (
          <div className={styles.list}>
            {(showAllBackups ? backups : backups.slice(0, 5)).map((b) => (
              <div key={b.file} className={styles.row}>
                <div>
                  <Text size={300} className={styles.mono}>
                    {b.file}
                  </Text>
                  <Caption1 className={`${styles.subtle} ${styles.nums}`} block>
                    {(b.bytes / 1024).toFixed(0)} KB · {new Date(b.modifiedAt).toLocaleString()}
                  </Caption1>
                  {confirmRestoreFile === b.file && (
                    <Caption1 className={styles.dangerText} role="status">
                      Stage this restore? The active database is replaced only when the service restarts; the current
                      database is kept as a pre-restore snapshot.
                    </Caption1>
                  )}
                </div>
                <span style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                  {confirmRestoreFile === b.file ? (
                    <>
                      <Button
                        size="small"
                        appearance="subtle"
                        className={styles.actionBtn}
                        onClick={() => {
                          setConfirmRestoreFile(null);
                          window.setTimeout(() => {
                            document.getElementById(`restore-backup-${b.file}`)?.focus();
                          }, 0);
                        }}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="small"
                        appearance="primary"
                        className={styles.actionBtn}
                        id={`confirm-restore-${b.file}`}
                        aria-label={`Stage restore of ${b.file}`}
                        onClick={() => {
                          setConfirmRestoreFile(null);
                          void api
                            .restoreBackup(b.file)
                            .then(() => {
                              succeed("Restore staged. Restart the Hermes 365 integration service to apply it.");
                              window.setTimeout(() => {
                                document.getElementById(`restore-backup-${b.file}`)?.focus();
                              }, 0);
                            })
                            .catch((e) => fail("We couldn't stage that restore.", e, "Restore staging failed."));
                        }}
                      >
                        Stage restore
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="small"
                      appearance="outline"
                      className={styles.actionBtn}
                      id={`restore-backup-${b.file}`}
                      aria-label={`Restore ${b.file}`}
                      onClick={() => setConfirmRestoreFile(b.file)}
                    >
                      Restore…
                    </Button>
                  )}
                </span>
              </div>
            ))}
            {backups.length > 5 && (
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <Caption1 className={styles.subtle}>
                  Showing {showAllBackups ? backups.length : 5} of {backups.length} backups
                </Caption1>
                <Button
                  size="small"
                  appearance="subtle"
                  className={styles.actionBtn}
                  aria-expanded={showAllBackups}
                  onClick={() => setShowAllBackups((v) => !v)}
                >
                  {showAllBackups ? "Show fewer" : "Show all"}
                </Button>
              </div>
            )}
          </div>
        )}
      </section>

      <section className={styles.section} aria-label="Recent service logs">
        <div className={styles.row} style={{ borderBottom: "none", padding: 0 }}>
          <div>
            <Subtitle2>Recent service logs (redacted)</Subtitle2>
            <Caption1 block className={styles.subtle}>
              Bounded in-memory structured events with credentials and bearer tokens scrubbed.
            </Caption1>
          </div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
            {(["error", "warn", "info"] as const).map((lvl) => (
              <Button
                key={lvl}
                size="small"
                appearance={logLevelFilter === lvl ? "primary" : "outline"}
                className={styles.actionBtn}
                onClick={() => {
                  setLogLevelFilter(lvl);
                  loadServiceLogs(lvl);
                }}
              >
                {lvl.toUpperCase()}
              </Button>
            ))}
            <Button
              size="small"
              appearance="outline"
              className={styles.actionBtn}
              icon={<ArrowClockwiseRegular />}
              disabled={logsLoading}
              onClick={() => loadServiceLogs(logLevelFilter)}
            >
              {logsLoading ? "Loading..." : "Load logs"}
            </Button>
          </div>
        </div>
        {logsError && (
          <Caption1 role="alert" className={styles.dangerText}>
            {logsError}
          </Caption1>
        )}
        {serviceLogs.length > 0 && (
          <div className={styles.list}>
            {serviceLogs.slice(0, 30).map((entry) => (
              <div
                key={`${entry.ts}-${entry.event}-${entry.correlationId ?? JSON.stringify(entry.fields)}`}
                className={styles.row}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0, flex: 1 }}>
                  <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                    <Badge
                      appearance="tint"
                      color={entry.level === "error" ? "danger" : entry.level === "warn" ? "warning" : "informative"}
                    >
                      {entry.level}
                    </Badge>
                    <Text size={200} className={styles.mono}>
                      {entry.event}
                    </Text>
                    <Caption1 className={`${styles.subtle} ${styles.nums}`}>
                      {new Date(entry.ts).toLocaleTimeString()}
                    </Caption1>
                  </div>
                  {Object.keys(entry.fields ?? {}).length > 0 && (
                    <Caption1 className={`${styles.mono} ${styles.subtle}`}>
                      {JSON.stringify(entry.fields).slice(0, 240)}
                    </Caption1>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className={styles.dangerSection} aria-label="Service lifecycle controls">
        <Subtitle2 className={styles.dangerHeading}>Service lifecycle &amp; remote recovery</Subtitle2>
        {metrics?.pendingRestore && (
          <div role="status" className={styles.warningItem}>
            <Text size={200} weight="semibold">
              A staged database restore is pending. Restart the integration service below to apply it.
            </Text>
          </div>
        )}
        <div className={styles.row}>
          <div>
            <Text className={styles.fieldLabel} block>
              Restart Integration Service
            </Text>
            <Caption1 className={styles.subtle}>
              Drains SSE connections and exits cleanly so launchd / systemd / Docker respawns the service.
            </Caption1>
          </div>
          <span style={{ display: "inline-flex", gap: "8px", flexWrap: "wrap" }}>
            {confirmRestartService ? (
              <>
                <Button
                  size="small"
                  appearance="subtle"
                  className={styles.actionBtn}
                  onClick={() => setConfirmRestartService(false)}
                >
                  Cancel
                </Button>
                <Button
                  size="small"
                  appearance="primary"
                  className={styles.actionBtn}
                  disabled={restartingTarget !== null}
                  onClick={() => void handleRestartService()}
                >
                  {restartingTarget === "service" ? "Restarting..." : "Confirm restart"}
                </Button>
              </>
            ) : (
              <Button
                size="small"
                appearance="outline"
                className={styles.actionBtn}
                disabled={restartingTarget !== null}
                onClick={() => setConfirmRestartService(true)}
              >
                Restart service…
              </Button>
            )}
          </span>
        </div>
        <div className={styles.row}>
          <div>
            <Text className={styles.fieldLabel} block>
              Restart Hermes Gateway
            </Text>
            <Caption1 className={styles.subtle}>
              Runs <code>hermes gateway restart</code> on the host to recover an offline gateway.
            </Caption1>
          </div>
          <span style={{ display: "inline-flex", gap: "8px", flexWrap: "wrap" }}>
            {confirmRestartGateway ? (
              <>
                <Button
                  size="small"
                  appearance="subtle"
                  className={styles.actionBtn}
                  onClick={() => setConfirmRestartGateway(false)}
                >
                  Cancel
                </Button>
                <Button
                  size="small"
                  appearance="primary"
                  className={styles.actionBtn}
                  disabled={restartingTarget !== null}
                  onClick={() => void handleRestartGateway()}
                >
                  {restartingTarget === "gateway" ? "Restarting..." : "Confirm gateway restart"}
                </Button>
              </>
            ) : (
              <Button
                size="small"
                appearance="outline"
                className={styles.actionBtn}
                disabled={restartingTarget !== null}
                onClick={() => setConfirmRestartGateway(true)}
              >
                Restart gateway…
              </Button>
            )}
          </span>
        </div>
      </section>
    </div>
  );
}
