import {
  Badge,
  Caption1,
  makeStyles,
  Text,
  tokens,
} from "@fluentui/react-components";
import { AlertRegular } from "@fluentui/react-icons";
import { EmptyState, PageHeader } from "@hermes365/ui";
import type { AuditEventDto } from "../api/client.js";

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
    padding: "12px 10px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    gap: "12px",
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  mono: {
    fontFamily: "SF Mono, Cascadia Code, ui-monospace, monospace",
    fontSize: "12px",
    fontVariantNumeric: "tabular-nums",
  },
});

export interface NotificationsViewProps {
  events: AuditEventDto[];
}

export function NotificationsView({ events }: NotificationsViewProps) {
  const styles = useStyles();
  return (
    <div className={styles.page}>
      <PageHeader
        title="Notifications"
        subtitle="Chronological log of agent dispatches, approval decisions, and security events."
      />

      {events.length === 0 ? (
        <EmptyState
          icon={<AlertRegular />}
          title="No notifications yet"
          description="Agent activity, approvals, and security events will appear here as your workspace runs."
        />
      ) : (
        <div className={styles.list}>
          {events.map((ev) => (
            <div key={ev.id} className={styles.row}>
              <div>
                <Text weight="medium" size={300}>
                  {ev.action}
                </Text>
                <div>
                  <Caption1 className={styles.subtle}>
                    {ev.target} · {ev.correlationId.slice(0, 8)}
                  </Caption1>
                </div>
              </div>
              <div style={{ display: "flex", gap: "8px", alignItems: "center", flexShrink: 0 }}>
                <Badge appearance="tint" color={ev.outcome === "allowed" ? "success" : "danger"} size="small">
                  {ev.outcome}
                </Badge>
                <span className={`${styles.mono} ${styles.subtle}`}>
                  {new Date(ev.createdAt).toLocaleString()}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
