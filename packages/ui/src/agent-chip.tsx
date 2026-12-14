import {
  Avatar,
  Badge,
  Caption1,
  makeStyles,
  mergeClasses,
  Text,
  tokens,
} from "@fluentui/react-components";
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
  },
  subText: {
    color: tokens.colorNeutralForeground3,
    fontVariantNumeric: "tabular-nums",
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
  agent: Pick<
    AgentProfile,
    "slug" | "displayName" | "sectionName" | "model" | "status" | "isChiefOfStaff"
  >;
  compact?: boolean;
  className?: string;
}

export function AgentIdentityChip({ agent, compact = false, className }: AgentIdentityChipProps) {
  const styles = useStyles();
  const secondaryParts = [agent.sectionName, agent.model].filter(Boolean);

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
          <Text weight="semibold" size={300} className={styles.truncate}>
            {agent.displayName}
          </Text>
          {agent.isChiefOfStaff && (
            <Badge appearance="tint" color="brand" size="small">
              Chief of Staff
            </Badge>
          )}
        </div>
        {!compact && (
          <Caption1 className={mergeClasses(styles.subText, styles.truncate)}>
            {secondaryParts.length > 0 ? secondaryParts.join(" · ") : agent.slug}
          </Caption1>
        )}
      </div>
    </div>
  );
}
