import { useState, type ReactNode } from "react";
import { Button, Caption1, makeStyles, tokens } from "@fluentui/react-components";
import { CheckmarkRegular, CopyRegular } from "@fluentui/react-icons";

const useStyles = makeStyles({
  root: {
    display: "flex",
    flexDirection: "column",
    gap: "10px",
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    color: tokens.colorNeutralForeground1,
    wordBreak: "break-word",
  },
  h1: {
    margin: "8px 0 2px",
    fontSize: tokens.fontSizeBase500,
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: tokens.lineHeightBase500,
    letterSpacing: "-0.015em",
  },
  h2: {
    margin: "6px 0 2px",
    fontSize: tokens.fontSizeBase400,
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: tokens.lineHeightBase400,
    letterSpacing: "-0.01em",
  },
  h3: {
    margin: "4px 0 0",
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: tokens.lineHeightBase300,
  },
  p: {
    margin: 0,
  },
  ul: {
    margin: 0,
    paddingLeft: "20px",
    display: "flex",
    flexDirection: "column",
    gap: "4px",
  },
  ol: {
    margin: 0,
    paddingLeft: "20px",
    display: "flex",
    flexDirection: "column",
    gap: "4px",
  },
  blockquote: {
    margin: 0,
    paddingLeft: "12px",
    borderLeft: `3px solid ${tokens.colorBrandStroke1}`,
    color: tokens.colorNeutralForeground2,
  },
  inlineCode: {
    fontFamily: "SF Mono, Cascadia Code, ui-monospace, monospace",
    fontSize: "0.875em",
    padding: "1px 5px",
    borderRadius: tokens.borderRadiusSmall,
    backgroundColor: tokens.colorNeutralBackground3,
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
  pre: {
    margin: 0,
    padding: "12px 14px",
    overflowX: "auto",
    fontFamily: "SF Mono, Cascadia Code, ui-monospace, monospace",
    fontSize: "12.5px",
    lineHeight: "1.55",
    color: tokens.colorNeutralForeground1,
  },
  link: {
    color: tokens.colorBrandForegroundLink,
    textDecorationLine: "underline",
  },
  hr: {
    border: "none",
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    margin: "4px 0",
  },
});

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const styles = useStyles();
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className={styles.codeBlock}>
      <div className={styles.codeHeader}>
        <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>
          {lang || "code"}
        </Caption1>
        <Button
          size="small"
          appearance="subtle"
          icon={copied ? <CheckmarkRegular /> : <CopyRegular />}
          onClick={handleCopy}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <pre className={styles.pre}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInline(text: string, inlineCodeClass: string, linkClass: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const raw = match[0];
    if (raw.startsWith("`")) {
      nodes.push(
        <code key={key++} className={inlineCodeClass}>
          {raw.slice(1, -1)}
        </code>
      );
    } else if (raw.startsWith("**")) {
      nodes.push(<strong key={key++}>{raw.slice(2, -2)}</strong>);
    } else if (raw.startsWith("*")) {
      nodes.push(<em key={key++}>{raw.slice(1, -1)}</em>);
    } else if (match[2] && match[3]) {
      nodes.push(
        <a
          key={key++}
          href={match[3]}
          target="_blank"
          rel="noopener noreferrer"
          className={linkClass}
        >
          {match[2]}
        </a>
      );
    }
    lastIndex = match.index + raw.length;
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
      if (level === 1) blocks.push(<h2 key={key++} className={styles.h1}>{content}</h2>);
      else if (level === 2) blocks.push(<h3 key={key++} className={styles.h2}>{content}</h3>);
      else blocks.push(<h4 key={key++} className={styles.h3}>{content}</h4>);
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
        </blockquote>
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
      blocks.push(<ul key={key++} className={styles.ul}>{items}</ul>);
      continue;
    }

    if (/^\d+\.\s+/.test(line.trim())) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? "").trim())) {
        const itemText = (lines[i] ?? "").trim().replace(/^\d+\.\s+/, "");
        items.push(<li key={items.length}>{renderInline(itemText, styles.inlineCode, styles.link)}</li>);
        i++;
      }
      blocks.push(<ol key={key++} className={styles.ol}>{items}</ol>);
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
      !(lines[i] ?? "").startsWith("> ")
    ) {
      paraLines.push(lines[i] ?? "");
      i++;
    }
    blocks.push(
      <p key={key++} className={styles.p}>
        {renderInline(paraLines.join("\n"), styles.inlineCode, styles.link)}
      </p>
    );
  }

  return <div className={styles.root}>{blocks}</div>;
}
