import { useEffect, useState } from "react";
import {
  Badge,
  Button,
  Caption1,
  Input,
  makeStyles,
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
  StopRegular,
} from "@fluentui/react-icons";
import type { HealthDetailed } from "@hermes365/contracts";
import { PageHeader, type TeamsThemeMode } from "@hermes365/ui";
import type { Hermes365ApiClient } from "../api/client.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "24px",
    padding: "24px 32px 32px",
    maxWidth: "960px",
    margin: "0 auto",
  },
  section: {
    display: "flex",
    flexDirection: "column",
    gap: "10px",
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
    padding: "10px 8px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    flexWrap: "wrap",
  },
  formRow: {
    display: "flex",
    gap: "8px",
    flexWrap: "wrap",
    alignItems: "center",
    padding: "12px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  mono: {
    fontFamily: "SF Mono, Cascadia Code, ui-monospace, monospace",
    fontSize: "12px",
  },
});

export interface DiagnosticsViewProps {
  health: HealthDetailed | null;
  inTeams: boolean;
  themeMode: TeamsThemeMode;
  api: Hermes365ApiClient;
  onThemeModeChange: (mode: TeamsThemeMode) => void;
  onRefresh: () => void;
}

export function DiagnosticsView({
  health,
  inTeams,
  themeMode,
  api,
  onThemeModeChange,
  onRefresh,
}: DiagnosticsViewProps) {
  const styles = useStyles();
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [activeRuns, setActiveRuns] = useState<
    Array<{ runId: string; profileSlug: string; projectId: string | null; status: string; startedAt: string }>
  >([]);
  const [principals, setPrincipals] = useState<
    Array<{ entraOid: string; tenantId: string; displayName: string; email: string; role: string; createdAt: string }>
  >([]);
  const [newOid, setNewOid] = useState("");
  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState<"owner" | "collaborator" | "viewer">("collaborator");

  const loadOps = () => {
    void api.listActiveRuns().then(setActiveRuns).catch(() => setActiveRuns([]));
    void api.listPrincipals().then(setPrincipals).catch(() => setPrincipals([]));
  };

  useEffect(() => {
    loadOps();
  }, [api]);

  const capabilities: Array<[string, boolean]> = health
    ? [
        ["Gateway Reachable", health.hermes.gatewayReachable],
        ["Runs API (/v1/runs)", health.hermes.runsApi],
        ["Profile Multiplexing (/p/{profile})", health.hermes.profileMultiplexing],
        ["Room Grants (/v1/room-members)", health.hermes.roomGrants],
        ["Native Kanban CLI", health.hermes.kanbanCli],
        ["Native Projects CLI", health.hermes.projectsCli],
        ["Scheduled Jobs API", health.hermes.jobsApi],
        ["hermes-teammates Plugin", health.hermes.teammatesPlugin],
      ]
    : [];

  const handleBackup = async () => {
    setBackingUp(true);
    setStatusMsg(null);
    try {
      const res = await api.triggerBackup();
      setStatusMsg(`Snapshot saved to ${res.backupPath}`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Backup failed");
    } finally {
      setBackingUp(false);
    }
  };

  const handleProactiveTest = async () => {
    setStatusMsg(null);
    try {
      const res = await api.testProactivePing();
      setStatusMsg(`Proactive ping delivered to conversation ${res.conversationId.slice(0, 16)}...`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Proactive ping failed");
    }
  };

  const handleAddPrincipal = async () => {
    if (!newOid.trim()) return;
    setStatusMsg(null);
    try {
      await api.upsertPrincipal({
        entraOid: newOid.trim(),
        displayName: newName.trim(),
        email: "",
        role: newRole,
      });
      setNewOid("");
      setNewName("");
      setStatusMsg("Principal access updated.");
      loadOps();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Failed to add principal");
    }
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Settings & Diagnostics"
        subtitle="Active executions, RBAC principals, proactive delivery checks, and Hermes capabilities."
        actions={
          <>
            <Button
              appearance="subtle"
              size="small"
              icon={<ChatRegular />}
              onClick={() => void handleProactiveTest()}
            >
              Test Proactive Ping
            </Button>
            <Button
              appearance="secondary"
              size="small"
              icon={<DatabaseRegular />}
              disabled={backingUp}
              onClick={() => void handleBackup()}
            >
              {backingUp ? "Backing up..." : "Backup SQLite"}
            </Button>
            <Button
              appearance="primary"
              size="small"
              icon={<ArrowClockwiseRegular />}
              onClick={() => {
                onRefresh();
                loadOps();
              }}
            >
              Refresh
            </Button>
          </>
        }
      />

      {statusMsg && (
        <Caption1 className={styles.mono} style={{ color: tokens.colorBrandForeground1 }}>
          {statusMsg}
        </Caption1>
      )}

      {!inTeams && (
        <section className={styles.section}>
          <Subtitle2 as="h2">Appearance</Subtitle2>
          <Caption1 className={styles.subtle}>
            Synced automatically when running inside Microsoft Teams.
          </Caption1>
          <div style={{ display: "flex", gap: "8px" }}>
            {(["default", "dark", "contrast"] as TeamsThemeMode[]).map((mode) => (
              <Button
                key={mode}
                size="small"
                appearance={themeMode === mode ? "primary" : "secondary"}
                onClick={() => onThemeModeChange(mode)}
              >
                {mode === "default" ? "Light" : mode === "dark" ? "Dark" : "High Contrast"}
              </Button>
            ))}
          </div>
        </section>
      )}

      <section className={styles.section}>
        <Subtitle2 as="h2">Active executions ({activeRuns.length})</Subtitle2>
        {activeRuns.length === 0 ? (
          <Caption1 className={styles.subtle}>No agent runs currently executing.</Caption1>
        ) : (
          <div className={styles.list}>
            {activeRuns.map((r) => (
              <div key={r.runId} className={styles.row}>
                <div>
                  <Text weight="medium" size={300}>{r.profileSlug}</Text>
                  <Caption1 className={`${styles.mono} ${styles.subtle}`} block>
                    {r.runId} · Started {new Date(r.startedAt).toLocaleTimeString()}
                  </Caption1>
                </div>
                <Button
                  size="small"
                  appearance="secondary"
                  icon={<StopRegular />}
                  onClick={() =>
                    void api
                      .stopRun(r.runId, r.profileSlug)
                      .then(loadOps)
                      .catch(() => undefined)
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
        <Subtitle2 as="h2">Authorized principals (RBAC)</Subtitle2>
        <div className={styles.formRow}>
          <Input
            placeholder="Microsoft Entra Object ID (OID)"
            value={newOid}
            onChange={(_ev, d) => setNewOid(d.value)}
          />
          <Input
            placeholder="Display name"
            value={newName}
            onChange={(_ev, d) => setNewName(d.value)}
          />
          {(["owner", "collaborator", "viewer"] as const).map((r) => (
            <Button
              key={r}
              size="small"
              appearance={newRole === r ? "primary" : "subtle"}
              onClick={() => setNewRole(r)}
            >
              {r}
            </Button>
          ))}
          <Button
            size="small"
            appearance="primary"
            icon={<PersonAddRegular />}
            disabled={!newOid.trim()}
            onClick={() => void handleAddPrincipal()}
          >
            Add
          </Button>
        </div>
        <div className={styles.list}>
          {principals.map((p) => (
            <div key={p.entraOid} className={styles.row}>
              <div>
                <Text weight="medium" size={300}>{p.displayName || p.entraOid}</Text>
                <Caption1 className={`${styles.mono} ${styles.subtle}`} block>
                  {p.entraOid}
                </Caption1>
              </div>
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <Badge appearance="tint" size="small">{p.role}</Badge>
                <Button
                  size="small"
                  appearance="subtle"
                  icon={<DeleteRegular />}
                  aria-label={`Remove ${p.displayName || p.entraOid}`}
                  onClick={() => void api.deletePrincipal(p.entraOid).then(loadOps).catch(() => undefined)}
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className={styles.section}>
        <Subtitle2 as="h2">Hermes capabilities</Subtitle2>
        <div className={styles.list}>
          {capabilities.map(([label, supported]) => (
            <div key={label} className={styles.row}>
              <Text size={300}>{label}</Text>
              <Badge appearance="tint" color={supported ? "success" : "subtle"} size="small">
                {supported ? "Available" : "Disabled"}
              </Badge>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
