import type { ReactNode } from "react";
import { Body1, Caption1, makeStyles, Title3, tokens } from "@fluentui/react-components";

const useStyles = makeStyles({
  header: {
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: "16px",
    flexWrap: "wrap",
    paddingBottom: "16px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  titleGroup: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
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
    fontFamily: tokens.fontFamilyBase,
    fontStyle: "italic",
    fontWeight: tokens.fontWeightRegular,
    letterSpacing: "0",
  },
  subtitle: {
    color: tokens.colorNeutralForeground2,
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

/**
 * Font for the one italic accent device. Legacy export name kept for API
 * compatibility; per DESIGN.md this is the Fluent base stack (no serif,
 * no webfont). Resolves through the Fluent CSS variable, so it tracks the
 * active Teams theme instead of naming a nonexistent font family.
 */
export const SERIF_ACCENT_FONT = tokens.fontFamilyBase;

export interface PageHeaderProps {
  title: string;
  /** Quiet group label above the title, e.g. "Workspace" or "Organization". */
  eyebrow?: string;
  /**
   * A word/phrase inside `title` rendered in italic (the single signature
   * accent, in the Fluent base font). Accessible name is unchanged, since
   * text content is identical.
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
    if (idx < 0) {
      const message = `PageHeader titleAccent "${titleAccent}" is not a substring of title "${title}".`;
      if (process.env.NODE_ENV !== "production") {
        throw new Error(message);
      }
      console.error(message);
      return title;
    }
    return (
      <>
        {title.slice(0, idx)}
        <em className={styles.accent}>{titleAccent}</em>
        {title.slice(idx + titleAccent.length)}
      </>
    );
  };
  return (
    <header className={styles.header}>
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
    </header>
  );
}
