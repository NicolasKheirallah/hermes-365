import type { ReactNode } from "react";
import { Body1, Caption1, makeStyles, Title3, tokens } from "@fluentui/react-components";

const useStyles = makeStyles({
  header: {
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: "16px",
    flexWrap: "wrap",
    paddingBottom: "20px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  titleGroup: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    minWidth: 0,
    maxWidth: "720px",
  },
  eyebrow: {
    color: tokens.colorNeutralForeground3,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    fontSize: "11px",
  },
  title: {
    letterSpacing: "-0.015em",
    color: tokens.colorNeutralForeground1,
    fontSize: "24px",
    lineHeight: "30px",
    fontWeight: tokens.fontWeightSemibold,
    "@media (max-width: 560px)": { fontSize: "20px", lineHeight: "26px" },
  },
  accent: {
    fontFamily: "tokens.fontFamilyBase",
    fontStyle: "italic",
    fontWeight: tokens.fontWeightRegular,
    letterSpacing: "0",
  },
  subtitle: {
    color: tokens.colorNeutralForeground3,
    maxWidth: "640px",
    lineHeight: "20px",
  },
  actions: {
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    flexWrap: "wrap",
    gap: "8px",
    flexShrink: 1,
    minWidth: 0,
    paddingTop: "4px",
  },
});

/** Local serif stack for the one editorial accent word (editorial italic accent). */
export const SERIF_ACCENT_FONT = "tokens.fontFamilyBase";

export interface PageHeaderProps {
  title: string;
  /** Quiet numbered/preamble label above the title, e.g. "02 · Organization". */
  eyebrow?: string;
  /**
   * A word/phrase inside `title` rendered in local serif italic (the single
   * signature accent). Accessible name is unchanged, since text content is identical.
   */
  titleAccent?: string;
  subtitle?: string;
  actions?: ReactNode;
}

export function PageHeader({ title, eyebrow, titleAccent, subtitle, actions }: PageHeaderProps) {
  const styles = useStyles();
  const renderTitle = (): ReactNode => {
    if (!titleAccent) return title;
    const idx = title.indexOf(titleAccent);
    if (idx < 0) return title;
    return (
      <>
        {title.slice(0, idx)}
        <em className={styles.accent}>{titleAccent}</em>
        {title.slice(idx + titleAccent.length)}
      </>
    );
  };
  return (
    <div className={styles.header}>
      <div className={styles.titleGroup}>
        {eyebrow && (
          <Caption1 className={styles.eyebrow} aria-hidden="true">
            {eyebrow}
          </Caption1>
        )}
        <Title3 as="h1" className={styles.title}>
          {renderTitle()}
        </Title3>
        {subtitle && <Body1 className={styles.subtitle}>{subtitle}</Body1>}
      </div>
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}
