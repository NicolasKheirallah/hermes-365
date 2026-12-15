import { Avatar, Badge, Caption1, makeStyles, mergeClasses, Text, tokens } from "@fluentui/react-components";
import type { AgentProfile } from "@hermes365/contracts";

const useStyles = makeStyles({
  chip: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    minWidth: 0,
  },
  meta: {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    gap: "2px",
  },
  nameRow: {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    minWidth: 0,
  },
  truncate: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    // As a flex child of nameRow/secondaryRow, the text must be allowed
    // to shrink below its content size or ellipsis never engages and the
    // chip overflows narrow rails/panels instead of truncating.
    minWidth: 0,
  },
  chiefBadge: {
    whiteSpace: "nowrap",
    flexShrink: 0,
  },
  subText: {
    color: tokens.colorNeutralForeground2,
    fontVariantNumeric: "tabular-nums",
  },
  secondaryRow: {
    display: "flex",
    alignItems: "baseline",
    gap: "6px",
    minWidth: 0,
  },
  runningGroup: {
    display: "inline-flex",
    alignItems: "baseline",
    gap: "6px",
    whiteSpace: "nowrap",
    flexShrink: 0,
  },
  runningText: {
    flexShrink: 0,
    fontVariantNumeric: "tabular-nums",
  },
  srOnly: {
    position: "absolute",
    width: "1px",
    height: "1px",
    padding: "0",
    margin: "-1px",
    overflow: "hidden",
    clip: "rect(0, 0, 0, 0)",
    whiteSpace: "nowrap",
    border: "0",
  },
});

function mapPresence(status: AgentProfile["status"]): "available" | "busy" | "away" | "offline" | "unknown" {
  switch (status) {
    case "idle":
      return "available";
    case "running":
      return "busy";
    case "awaiting_approval":
      return "away";
    case "offline":
      return "offline";
    default:
      return "unknown";
  }
}

export interface AgentIdentityChipProps {
  agent: Pick<AgentProfile, "slug" | "displayName" | "sectionName" | "model" | "status" | "isChiefOfStaff"> & {
    activeRunCount?: number;
  };
  activeRunCount?: number;
  compact?: boolean;
  className?: string;
}

export function AgentIdentityChip({ agent, activeRunCount, compact = false, className }: AgentIdentityChipProps) {
  const styles = useStyles();
  const runCount = activeRunCount ?? agent.activeRunCount ?? 0;
  const hasActiveRuns = runCount > 0;
  const baseParts = [agent.sectionName, agent.model].filter(Boolean);
  const secondaryText = baseParts.length > 0 ? baseParts.join(" · ") : agent.slug;
  const statusText = `Status: ${agent.status.replace(/_/g, " ")}${
    hasActiveRuns ? `, ${runCount} active ${runCount === 1 ? "run" : "runs"}` : ""
  }`;

  return (
    <div className={mergeClasses(styles.chip, className)}>
      <Avatar
        name={agent.displayName}
        size={compact ? 28 : 32}
        color={agent.isChiefOfStaff ? "brand" : "colorful"}
        badge={{ status: mapPresence(agent.status) }}
      />
      <div className={styles.meta}>
        <div className={styles.nameRow}>
          <Text weight="semibold" size={300} className={styles.truncate} title={agent.displayName}>
            {agent.displayName}
          </Text>
          <span className={styles.srOnly}>{statusText}</span>
          {agent.isChiefOfStaff && (
            <Badge appearance="tint" color="brand" size="small" className={styles.chiefBadge}>
              Chief of Staff
            </Badge>
          )}
        </div>
        {!compact && (
          <div className={styles.secondaryRow}>
            <Caption1 className={mergeClasses(styles.subText, styles.truncate)} title={secondaryText}>
              {secondaryText}
            </Caption1>
            {hasActiveRuns && (
              <span className={styles.runningGroup}>
                <span aria-hidden="true" className={styles.subText}>
                  ·
                </span>
                <Caption1 className={mergeClasses(styles.subText, styles.runningText)}>{runCount} running</Caption1>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
