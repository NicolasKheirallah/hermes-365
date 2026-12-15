import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Caption1, makeStyles, Text, tokens } from "@fluentui/react-components";
import { CheckmarkRegular, CopyRegular } from "@fluentui/react-icons";

const useStyles = makeStyles({
  root: {
    display: "flex",
    flexDirection: "column",
    gap: "12px",
    alignItems: "flex-start",
    padding: "24px",
    color: tokens.colorNeutralForeground1,
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "2px",
    },
  },
  title: {
    margin: 0,
  },
  desc: {
    color: tokens.colorNeutralForeground2,
    maxWidth: "560px",
  },
  actions: {
    display: "flex",
    gap: "8px",
    alignItems: "center",
    flexWrap: "wrap",
  },
  details: {
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase200,
  },
  pre: {
    whiteSpace: "pre-wrap",
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: "12.5px",
    lineHeight: "1.55",
    color: tokens.colorNeutralForeground2,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    padding: "12px",
    maxHeight: "240px",
    overflow: "auto",
    margin: "8px 0 0",
  },
});

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Short label for the boundary region (e.g. "the current view"). */
  label?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

function isChunkLoadError(error: Error): boolean {
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk/i.test(
    error.message,
  );
}

function CopyErrorDetailsButton({ error }: { error: Error }) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const handleCopy = () => {
    if (!navigator.clipboard?.writeText) {
      setCopyFailed(true);
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopyFailed(false), 2500);
      return;
    }
    const details = error.stack ? `${error.message}\n\n${error.stack}` : error.message;
    void navigator.clipboard
      .writeText(details)
      .then(() => {
        setCopyFailed(false);
        setCopied(true);
        window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => {
        setCopyFailed(true);
        window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopyFailed(false), 2500);
      });
  };

  return (
    <Button appearance="subtle" icon={copied ? <CheckmarkRegular /> : <CopyRegular />} onClick={handleCopy}>
      {copied ? "Copied" : copyFailed ? "Copy failed" : "Copy error details"}
    </Button>
  );
}

/**
 * Catches render/lazy-load failures so one bad view (or a stale chunk after
 * a redeploy) shows a recoverable panel instead of blanking the whole app.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };
  private panelRef = { current: null as HTMLDivElement | null };

  override componentDidUpdate(_prevProps: ErrorBoundaryProps, prevState: ErrorBoundaryState): void {
    if (this.state.error && !prevState.error) {
      this.panelRef.current?.focus({ preventScroll: true });
    }
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error): void {
    console.error(JSON.stringify({ level: "error", event: "ui.error_boundary", error: error.message }));
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleRetry = (): void => {
    this.setState({ error: null });
  };

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <ErrorFallback
        error={error}
        label={this.props.label}
        panelRef={this.panelRef}
        onReload={this.handleReload}
        onRetry={this.handleRetry}
      />
    );
  }
}

function ErrorFallback({
  error,
  label,
  panelRef,
  onReload,
  onRetry,
}: {
  error: Error;
  label?: string;
  panelRef: { current: HTMLDivElement | null };
  onReload: () => void;
  onRetry: () => void;
}) {
  const styles = useStyles();
  const chunkError = isChunkLoadError(error);
  return (
    <div ref={panelRef} tabIndex={-1} role="alert" className={styles.root}>
      <Text as="h2" weight="semibold" size={400} className={styles.title}>
        {chunkError ? "A new version of Hermes 365 is available" : `Something went wrong in ${label ?? "this view"}`}
      </Text>
      <Caption1 className={styles.desc}>
        {chunkError
          ? "This tab still holds the previous version's code. Reloading will load the current version; your session and data are safe."
          : "The view failed to render. Trying again remounts it without losing your session; reloading the app also usually clears it."}
      </Caption1>
      <div className={styles.actions}>
        <Button appearance="primary" onClick={onReload}>
          Reload
        </Button>
        {/* Retry remounts the subtree in place. Hidden for chunk errors,
            where only a reload can fetch the current code. */}
        {!chunkError && (
          <Button appearance="secondary" onClick={onRetry}>
            Try again
          </Button>
        )}
        <CopyErrorDetailsButton error={error} />
      </div>
      <details className={styles.details}>
        <summary>Error details</summary>
        <pre className={styles.pre}>{error.message}</pre>
      </details>
    </div>
  );
}
