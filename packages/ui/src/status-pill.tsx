import { Badge, makeStyles, mergeClasses, tokens } from "@fluentui/react-components";

const useStyles = makeStyles({
  pill: {
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
  dot: {
    width: "7px",
    height: "7px",
    borderRadius: "50%",
    display: "inline-block",
    marginRight: "6px",
    flexShrink: 0,
  },
  // Foreground2 (not Foreground1): the darker step of each palette keeps
  // the dot distinguishable from the tint background in light theme
  // (marigold Foreground1 on its tint is ~2:1). In high contrast every
  // palette foreground resolves to white on black, so the dot stays
  // visible there too; the text label always carries the meaning, never
  // colour alone.
  healthy: { backgroundColor: tokens.colorPaletteGreenForeground2 },
  degraded: { backgroundColor: tokens.colorPaletteMarigoldForeground2 },
  offline: { backgroundColor: tokens.colorPaletteRedForeground2 },
  running: { backgroundColor: tokens.colorBrandForeground2 },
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
