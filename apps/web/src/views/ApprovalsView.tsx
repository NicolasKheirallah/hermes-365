import { useState } from "react";
import {
  Badge,
  Button,
  Caption1,
  makeStyles,
  Text,
  tokens,
} from "@fluentui/react-components";
import { CheckmarkRegular, DismissRegular, ShieldCheckmarkRegular } from "@fluentui/react-icons";
import type { ApprovalRequest } from "@hermes365/contracts";
import { EmptyState, PageHeader } from "@hermes365/ui";
import type { Hermes365ApiClient } from "../api/client.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
    padding: "24px 32px 32px",
    maxWidth: "960px",
    margin: "0 auto",
  },
  list: {
    display: "flex",
    flexDirection: "column",
  },
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "16px",
    padding: "14px 10px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    flexWrap: "wrap",
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  mono: {
    fontFamily: "SF Mono, Cascadia Code, ui-monospace, monospace",
    fontSize: "12px",
  },
});

export interface ApprovalsViewProps {
  approvals: ApprovalRequest[];
  api: Hermes365ApiClient;
  onChanged: () => void;
}

export function ApprovalsView({ approvals, api, onChanged }: ApprovalsViewProps) {
  const styles = useStyles();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (item: ApprovalRequest, decision: "approved" | "denied") => {
    setBusyId(item.id);
    setError(null);
    try {
      await api.decideApproval(item.id, {
        decision,
        nonce: item.nonce,
        reason: "Decided in Hermes 365 workspace",
      });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approval action failed");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title={`Approvals (${approvals.length})`}
        subtitle="Consequential agent actions pause here until approved. Decisions sync across Teams and Web."
      />

      {error && (
        <Text style={{ color: tokens.colorPaletteRedForeground1 }} size={200}>
          {error}
        </Text>
      )}

      {approvals.length === 0 ? (
        <EmptyState
          icon={<ShieldCheckmarkRegular />}
          title="All caught up"
          description="No consequential agent actions are waiting for your approval."
        />
      ) : (
        <div className={styles.list}>
          {approvals.map((item) => (
            <div key={item.id} className={styles.row}>
              <div style={{ display: "flex", flexDirection: "column", gap: "4px", minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <Text weight="semibold" size={300}>
                    {item.summary}
                  </Text>
                  <Badge
                    appearance="tint"
                    color={
                      item.riskLevel === "critical" || item.riskLevel === "high"
                        ? "danger"
                        : "warning"
                    }
                    size="small"
                  >
                    {item.riskLevel}
                  </Badge>
                </div>
                <Caption1 className={`${styles.mono} ${styles.subtle}`}>
                  {item.profileSlug} · {item.actionType} → {item.resourceTarget}
                </Caption1>
                <Caption1 className={styles.subtle}>
                  Run {item.runId} · Expires {new Date(item.expiresAt).toLocaleString()}
                </Caption1>
              </div>

              <div style={{ display: "flex", gap: "8px" }}>
                <Button
                  appearance="secondary"
                  size="small"
                  icon={<DismissRegular />}
                  disabled={busyId === item.id}
                  onClick={() => void decide(item, "denied")}
                >
                  Deny
                </Button>
                <Button
                  appearance="primary"
                  size="small"
                  icon={<CheckmarkRegular />}
                  disabled={busyId === item.id}
                  onClick={() => void decide(item, "approved")}
                >
                  Approve
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
