import type { ReactNode } from "react";
import { Body1, makeStyles, Subtitle2, tokens } from "@fluentui/react-components";

const useStyles = makeStyles({
  root: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    textAlign: "center",
    padding: "40px 24px",
    gap: "8px",
    maxWidth: "440px",
    margin: "0 auto",
  },
  icon: {
    color: tokens.colorNeutralForeground3,
    fontSize: "28px",
    marginBottom: "4px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  desc: {
    color: tokens.colorNeutralForeground3,
  },
  action: {
    marginTop: "8px",
  },
});

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  const styles = useStyles();
  return (
    <div className={styles.root}>
      {icon && <div className={styles.icon} aria-hidden="true">{icon}</div>}
      <Subtitle2>{title}</Subtitle2>
      <Body1 className={styles.desc}>{description}</Body1>
      {action && <div className={styles.action}>{action}</div>}
    </div>
  );
}
