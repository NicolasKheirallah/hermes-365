import { Badge, makeStyles, mergeClasses, tokens } from "@fluentui/react-components";

const useStyles = makeStyles({
  pill: {
    fontVariantNumeric: "tabular-nums",
  },
  dot: {
    width: "7px",
    height: "7px",
    borderRadius: "50%",
    display: "inline-block",
    marginRight: "6px",
  },
  healthy: { backgroundColor: tokens.colorPaletteGreenForeground1 },
  degraded: { backgroundColor: tokens.colorPaletteMarigoldForeground1 },
  offline: { backgroundColor: tokens.colorPaletteRedForeground1 },
  running: { backgroundColor: tokens.colorBrandForeground1 },
});

export interface StatusPillProps {
  state: "healthy" | "degraded" | "offline" | "running";
  label: string;
  className?: string;
}

export function StatusPill({ state, label, className }: StatusPillProps) {
  const styles = useStyles();
  const color =
    state === "healthy" ? "success" : state === "degraded" ? "warning" : state === "running" ? "brand" : "danger";

  return (
    <Badge appearance="tint" color={color} className={mergeClasses(styles.pill, className)}>
      <span className={`${styles.dot} ${styles[state]}`} aria-hidden="true" />
      {label}
    </Badge>
  );
}
