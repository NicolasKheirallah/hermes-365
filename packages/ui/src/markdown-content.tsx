import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Caption1, makeStyles, tokens } from "@fluentui/react-components";
import { CheckmarkRegular, CopyRegular } from "@fluentui/react-icons";

const useStyles = makeStyles({
  root: {
    display: "flex",
    flexDirection: "column",
    gap: "12px",
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase400,
    color: tokens.colorNeutralForeground1,
    wordBreak: "break-word",
  },
  // Heading margins are 0: the root flex column gap (12px) is the single
  // rhythm source, so headings do not sit tighter/looser than paragraphs.
  h1: {
    margin: 0,
    fontSize: tokens.fontSizeBase500,
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: tokens.lineHeightBase500,
    letterSpacing: "-0.015em",
  },
  h2: {
    margin: 0,
    fontSize: tokens.fontSizeBase400,
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: tokens.lineHeightBase400,
    letterSpacing: "-0.01em",
  },
  h3: {
    margin: 0,
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: tokens.lineHeightBase300,
  },
  p: {
    margin: 0,
    lineHeight: tokens.lineHeightBase400,
  },
  ul: {
    margin: 0,
    paddingLeft: "20px",
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    lineHeight: tokens.lineHeightBase400,
  },
  ol: {
    margin: 0,
    paddingLeft: "20px",
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    lineHeight: tokens.lineHeightBase400,
  },
  blockquote: {
    margin: 0,
    paddingLeft: "12px",
    // BrandStroke1 (not Stroke2): Stroke2 is a pale tint (#c5cbfa light)
    // that nearly vanishes on white; Stroke1 keeps the quote rule visible
    // in light/dark and resolves to white-on-black in high contrast.
    borderLeft: `2px solid ${tokens.colorBrandStroke1}`,
    color: tokens.colorNeutralForeground2,
    fontFamily: tokens.fontFamilyBase,
    fontStyle: "italic",
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase400,
  },
  inlineCode: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: "0.875em",
    padding: "1px 5px",
    borderRadius: tokens.borderRadiusSmall,
    backgroundColor: tokens.colorNeutralBackground3,
    // Border delineates inline code in high contrast, where
    // Background3 collapses to the same value as the surrounding surface.
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground1,
  },
  codeBlock: {
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    overflow: "hidden",
  },
  codeHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "4px 10px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  copyButton: {
    minHeight: "36px",
  },
  pre: {
    margin: 0,
    padding: "12px 14px",
    overflowX: "auto",
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: "12.5px",
    lineHeight: "1.55",
    color: tokens.colorNeutralForeground1,
  },
  link: {
    color: tokens.colorBrandForegroundLink,
    textDecorationLine: "underline",
    textUnderlineOffset: "3px",
    ":hover": {
      color: tokens.colorBrandForegroundLinkHover,
    },
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "2px",
      borderRadius: tokens.borderRadiusSmall,
    },
  },
  codeLang: {
    color: tokens.colorNeutralForeground2,
    fontFamily: tokens.fontFamilyMonospace,
  },
  hr: {
    border: "none",
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    margin: 0,
  },
  tableWrap: {
    overflowX: "auto",
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  table: {
    borderCollapse: "collapse",
    width: "100%",
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
  },
  th: {
    textAlign: "left",
    fontWeight: tokens.fontWeightSemibold,
    backgroundColor: tokens.colorNeutralBackground2,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    padding: "6px 10px",
  },
  td: {
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    padding: "6px 10px",
    verticalAlign: "top",
  },
});

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const styles = useStyles();
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const handleCopy = () => {
    // Guarded like ErrorBoundary's copy: in webviews without clipboard
    // permission writeText is absent and ?.then() would throw. Absence is a
    // failure too — surface it on the button, don't silently return.
    if (!navigator.clipboard?.writeText) {
      setCopyFailed(true);
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopyFailed(false), 2500);
      return;
    }
    void navigator.clipboard
      .writeText(code)
      .then(() => {
        setCopyFailed(false);
        setCopied(true);
        window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => {
        // Say so on the button instead of silently doing nothing.
        setCopyFailed(true);
        window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopyFailed(false), 2500);
      });
  };

  return (
    <div className={styles.codeBlock}>
      <div className={styles.codeHeader}>
        <Caption1 className={styles.codeLang}>{lang || "code"}</Caption1>
        <Button
          size="small"
          appearance="subtle"
          className={styles.copyButton}
          icon={copied ? <CheckmarkRegular /> : <CopyRegular />}
          onClick={handleCopy}
        >
          {copied ? "Copied" : copyFailed ? "Copy failed" : "Copy"}
        </Button>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: horizontally scrollable code region must be keyboard-focusable to scroll */}
      <section className={styles.pre} tabIndex={0} aria-label="Code block">
        <code>{code}</code>
      </section>
    </div>
  );
}

function renderInline(text: string, inlineCodeClass: string, linkClass: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))/g;
  let lastIndex = 0;
  let key = 0;
  let match = tokenRegex.exec(text);

  while (match !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const raw = match[0];
    if (raw.startsWith("`")) {
      nodes.push(
        <code key={key++} className={inlineCodeClass}>
          {raw.slice(1, -1)}
        </code>,
      );
    } else if (raw.startsWith("**")) {
      nodes.push(<strong key={key++}>{raw.slice(2, -2)}</strong>);
    } else if (raw.startsWith("*")) {
      nodes.push(<em key={key++}>{raw.slice(1, -1)}</em>);
    } else if (match[2] && match[3]) {
      nodes.push(
        <a key={key++} href={match[3]} target="_blank" rel="noopener noreferrer" className={linkClass}>
          {match[2]}
        </a>,
      );
    }
    lastIndex = match.index + raw.length;
    match = tokenRegex.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export interface MarkdownContentProps {
  text: string;
}

export function MarkdownContent({ text }: MarkdownContentProps) {
  const styles = useStyles();
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";

    // Fenced code block
    const fence = /^```([a-zA-Z0-9._-]*)\s*$/.exec(line.trim());
    if (fence) {
      const lang = fence[1] ?? "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[i] ?? "");
        i++;
      }
      i++; // skip closing fence
      blocks.push(<CodeBlock key={key++} lang={lang} code={codeLines.join("\n")} />);
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    if (/^---+$/.test(line.trim())) {
      blocks.push(<hr key={key++} className={styles.hr} />);
      i++;
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      const level = heading[1]?.length ?? 2;
      const content = renderInline(heading[2] ?? "", styles.inlineCode, styles.link);
      if (level === 1)
        blocks.push(
          <h2 key={key++} className={styles.h1}>
            {content}
          </h2>,
        );
      else if (level === 2)
        blocks.push(
          <h3 key={key++} className={styles.h2}>
            {content}
          </h3>,
        );
      else
        blocks.push(
          <h4 key={key++} className={styles.h3}>
            {content}
          </h4>,
        );
      i++;
      continue;
    }

    if (line.startsWith("> ")) {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? "").startsWith("> ")) {
        quoteLines.push((lines[i] ?? "").slice(2));
        i++;
      }
      blocks.push(
        <blockquote key={key++} className={styles.blockquote}>
          {renderInline(quoteLines.join(" "), styles.inlineCode, styles.link)}
        </blockquote>,
      );
      continue;
    }

    if (/^[-*]\s+/.test(line.trim())) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^[-*]\s+/.test((lines[i] ?? "").trim())) {
        const itemText = (lines[i] ?? "").trim().replace(/^[-*]\s+/, "");
        items.push(<li key={items.length}>{renderInline(itemText, styles.inlineCode, styles.link)}</li>);
        i++;
      }
      blocks.push(
        <ul key={key++} className={styles.ul}>
          {items}
        </ul>,
      );
      continue;
    }

    if (/^\d+\.\s+/.test(line.trim())) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? "").trim())) {
        const itemText = (lines[i] ?? "").trim().replace(/^\d+\.\s+/, "");
        items.push(<li key={items.length}>{renderInline(itemText, styles.inlineCode, styles.link)}</li>);
        i++;
      }
      blocks.push(
        <ol key={key++} className={styles.ol}>
          {items}
        </ol>,
      );
      continue;
    }

    // GFM table: header row followed by a separator row of dashes/pipes/colons
    const isSeparatorRow = (candidate: string) =>
      /^\s*\|?[\s:|-]+\|?\s*$/.test(candidate) && candidate.includes("-") && candidate.includes("|");
    if (line.includes("|") && i + 1 < lines.length && isSeparatorRow(lines[i + 1] ?? "")) {
      const splitRow = (row: string) =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const header = splitRow(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && (lines[i] ?? "").includes("|") && (lines[i] ?? "").trim()) {
        bodyRows.push(splitRow(lines[i] ?? ""));
        i++;
      }
      blocks.push(
        <div key={key++} className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                {header.map((cell) => (
                  <th key={cell} scope="col" className={styles.th}>
                    {renderInline(cell, styles.inlineCode, styles.link)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row) => (
                <tr key={row.join(" | ")}>
                  {row.map((cell, ci) => (
                    <td key={`${header[ci] ?? "col"}:${cell}`} className={styles.td}>
                      {renderInline(cell, styles.inlineCode, styles.link)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Paragraph (collect consecutive non-special lines)
    const paraLines: string[] = [line];
    i++;
    while (
      i < lines.length &&
      (lines[i] ?? "").trim() &&
      !(lines[i] ?? "").trim().startsWith("```") &&
      !/^#{1,3}\s+/.test(lines[i] ?? "") &&
      !/^[-*]\s+/.test((lines[i] ?? "").trim()) &&
      !/^\d+\.\s+/.test((lines[i] ?? "").trim()) &&
      !(lines[i] ?? "").startsWith("> ") &&
      // Stop before a table header row (pipe row followed by separator row).
      !(
        (lines[i] ?? "").includes("|") &&
        i + 1 < lines.length &&
        /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1] ?? "") &&
        (lines[i + 1] ?? "").includes("-")
      )
    ) {
      paraLines.push(lines[i] ?? "");
      i++;
    }
    blocks.push(
      <p key={key++} className={styles.p}>
        {renderInline(paraLines.join("\n"), styles.inlineCode, styles.link)}
      </p>,
    );
  }

  return <div className={styles.root}>{blocks}</div>;
}
