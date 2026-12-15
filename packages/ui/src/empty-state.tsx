import type { ReactNode } from "react";
import { Body1, Caption1, makeStyles, Subtitle2, tokens } from "@fluentui/react-components";

const useStyles = makeStyles({
  root: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    textAlign: "center",
    padding: "56px 24px 48px",
    gap: "10px",
    maxWidth: "480px",
    margin: "0 auto",
  },
  icon: {
    color: tokens.colorNeutralForeground3,
    fontSize: "32px",
    marginBottom: "4px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: "56px",
    height: "56px",
    borderRadius: "50%",
    backgroundColor: tokens.colorNeutralBackground2,
  },
  eyebrow: {
    color: tokens.colorNeutralForeground3,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    fontSize: "11px",
  },
  title: {
    fontSize: "18px",
    lineHeight: "24px",
    letterSpacing: "-0.01em",
  },
  desc: {
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase400,
    maxWidth: "420px",
  },
  action: {
    marginTop: "12px",
    display: "flex",
    gap: "8px",
    flexWrap: "wrap",
    justifyContent: "center",
  },
});

export interface EmptyStateProps {
  icon?: ReactNode;
  /** Quiet label above the title, e.g. "Nothing here yet". Screen-readers skip it; copy carries meaning. */
  eyebrow?: string;
  title: string;
  description: string;
  action?: ReactNode;
}

export function EmptyState({ icon, eyebrow, title, description, action }: EmptyStateProps) {
  const styles = useStyles();
  return (
    <div className={styles.root}>
      {icon && (
        <div className={styles.icon} aria-hidden="true">
          {icon}
        </div>
      )}
      {eyebrow && (
        <Caption1 className={styles.eyebrow} aria-hidden="true">
          {eyebrow}
        </Caption1>
      )}
      <Subtitle2 className={styles.title}>{title}</Subtitle2>
      <Body1 className={styles.desc}>{description}</Body1>
      {action && <div className={styles.action}>{action}</div>}
    </div>
  );
}
