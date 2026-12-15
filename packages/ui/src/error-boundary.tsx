import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Caption1, Text } from "@fluentui/react-components";
import { CheckmarkRegular, CopyRegular } from "@fluentui/react-icons";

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
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const handleCopy = () => {
    if (!navigator.clipboard?.writeText) return;
    const details = error.stack ? `${error.message}\n\n${error.stack}` : error.message;
    void navigator.clipboard
      .writeText(details)
      .then(() => {
        setCopied(true);
        window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => undefined);
  };

  return (
    <Button appearance="subtle" icon={copied ? <CheckmarkRegular /> : <CopyRegular />} onClick={handleCopy}>
      {copied ? "Copied" : "Copy error details"}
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

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const chunkError = isChunkLoadError(error);
    return (
      <div
        ref={this.panelRef}
        tabIndex={-1}
        role="alert"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "10px",
          alignItems: "flex-start",
          padding: "24px 32px",
        }}
      >
        <Text weight="semibold" size={400}>
          {chunkError
            ? "A new version of Hermes 365 is available"
            : `Something went wrong in ${this.props.label ?? "this view"}`}
        </Text>
        <Caption1>
          {chunkError
            ? "This tab still holds the previous version's code. Reloading will load the current version; your session and data are safe."
            : "The view failed to render. Reloading usually clears it; your session and data are safe."}
        </Caption1>
        <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
          <Button appearance="primary" onClick={this.handleReload}>
            Reload
          </Button>
          <CopyErrorDetailsButton error={error} />
        </div>
        <details>
          <summary>Error details</summary>
          <pre style={{ whiteSpace: "pre-wrap", fontSize: "12px" }}>{error.message}</pre>
        </details>
      </div>
    );
  }
}
