import { Badge, Button, Caption1, makeStyles, Spinner, Text, tokens } from "@fluentui/react-components";
import { MarkdownContent, PageHeader, SERIF_ACCENT_FONT } from "@hermes365/ui";
import { useEffect, useState } from "react";
import type { Hermes365ApiClient } from "../api/client.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "16px",
    padding: "24px clamp(16px, 4vw, 32px)",
    maxWidth: "860px",
    "@media (min-width: 1600px)": {
      maxWidth: "none",
    },
  },
  metaRow: {
    display: "flex",
    flexWrap: "wrap",
    gap: "8px 20px",
    alignItems: "center",
  },
  output: {
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    padding: "16px",
    overflowWrap: "anywhere",
  },
  errorBanner: {
    border: `1px solid ${tokens.colorPaletteRedBorderActive}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteRedBackground2,
    padding: "12px 16px",
    display: "flex",
    flexDirection: "column",
    gap: "8px",
  },
  retryBtn: {
    minHeight: "36px",
  },
  nums: {
    fontVariantNumeric: "tabular-nums",
  },
  usageNumeral: {
    fontFamily: SERIF_ACCENT_FONT,
    fontStyle: "italic",
    fontWeight: tokens.fontWeightMedium,
  },
});

export interface RunViewProps {
  api: Hermes365ApiClient;
  runId: string | null;
  profileSlug: string | null;
  defaultProfileSlug?: string | null;
}

type RunPayload = Record<string, unknown>;

function strField(run: RunPayload, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = run[k];
    if (typeof v === "string" && v.length > 0) return v;
  }
  return null;
}

function formatTime(v: unknown): string | null {
  if (typeof v === "string" && v) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? v : d.toLocaleString();
  }
  return null;
}

function statusColor(status: string | null): "success" | "danger" | "warning" | "brand" {
  switch (status) {
    case "completed":
      return "success";
    case "failed":
      return "danger";
    case "cancelled":
    case "unknown":
      return "warning";
    case "awaiting_approval":
    case "awaiting_clarification":
      return "warning";
    default:
      return "brand";
  }
}

/**
 * Deep-link landing for Teams run cards (`/app/runs/<id>?profile=<slug>`):
 * shows the Hermes run's status, output, error, and token usage.
 */
export function RunView({ api, runId, profileSlug, defaultProfileSlug }: RunViewProps) {
  const styles = useStyles();
  const [run, setRun] = useState<RunPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const profile = profileSlug ?? defaultProfileSlug ?? null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey is the intentional retry trigger (Retry button bumps it)
  useEffect(() => {
    if (!runId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void api
      .getRun(runId, profile ?? undefined)
      .then((res) => {
        if (cancelled) return;
        setRun(res);
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Could not load this run.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, runId, profile, reloadKey]);

  const status = run ? strField(run, "status") : null;
  const output = run ? strField(run, "outputText", "output", "output_text") : null;
  const runError = run ? strField(run, "error") : null;
  const sessionId = run ? strField(run, "sessionId", "session_id") : null;
  const startedAt = run ? formatTime(run.startedAt ?? run.started_at) : null;
  const completedAt = run ? formatTime(run.completedAt ?? run.completed_at) : null;
  const usage = run && typeof run.usage === "object" && run.usage !== null ? (run.usage as RunPayload) : null;
  const usageInputTokens = usage && typeof usage.inputTokens === "number" ? usage.inputTokens : null;
  const usageOutputTokens = usage && typeof usage.outputTokens === "number" ? usage.outputTokens : null;
  const usageTotalTokens = usage && typeof usage.totalTokens === "number" ? usage.totalTokens : null;
  const usageCacheReadTokens = usage && typeof usage.cacheReadTokens === "number" ? usage.cacheReadTokens : null;
  const usageCacheWriteTokens = usage && typeof usage.cacheWriteTokens === "number" ? usage.cacheWriteTokens : null;
  const usageReasoningTokens = usage && typeof usage.reasoningTokens === "number" ? usage.reasoningTokens : null;
  const usageParts = [
    ...(usageInputTokens !== null ? [{ value: usageInputTokens, label: "input" }] : []),
    ...(usageOutputTokens !== null ? [{ value: usageOutputTokens, label: "output" }] : []),
    ...(usageTotalTokens !== null ? [{ value: usageTotalTokens, label: "total" }] : []),
    ...(usageCacheReadTokens !== null ? [{ value: usageCacheReadTokens, label: "cache-read" }] : []),
    ...(usageCacheWriteTokens !== null ? [{ value: usageCacheWriteTokens, label: "cache-write" }] : []),
    ...(usageReasoningTokens !== null ? [{ value: usageReasoningTokens, label: "reasoning" }] : []),
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Run details"
        titleAccent="Run"
        subtitle={runId ? `Run ${runId}` : "No run specified in this link."}
      />

      {!runId && (
        <>
          <Caption1 role="status">
            This link didn&apos;t include a run id. Open the run from the Agents or Diagnostics view instead.
          </Caption1>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <Button as="a" href="#agents" appearance="subtle" size="small" className={styles.retryBtn}>
              Go to Agents
            </Button>
            <Button as="a" href="#diagnostics" appearance="subtle" size="small" className={styles.retryBtn}>
              Go to Diagnostics
            </Button>
          </div>
        </>
      )}

      {runId && loading && (
        <Caption1 role="status" aria-live="polite">
          <Spinner size="tiny" label="Loading run…" />
        </Caption1>
      )}

      {runId && !loading && error && (
        <div className={styles.errorBanner} role="alert">
          <Text size={300} weight="semibold">
            Couldn&apos;t load this run.
          </Text>
          <Caption1>{error}</Caption1>
          <div>
            <Button
              className={styles.retryBtn}
              size="small"
              appearance="secondary"
              onClick={() => setReloadKey((k) => k + 1)}
            >
              Retry
            </Button>
          </div>
        </div>
      )}

      {run && (
        <>
          <div className={styles.metaRow}>
            {status && (
              <Badge appearance="tint" color={statusColor(status)} size="medium">
                {status}
              </Badge>
            )}
            {profile && (
              <Caption1>
                Agent <Text weight="semibold">{profile}</Text>
              </Caption1>
            )}
            {sessionId && (
              <Caption1>
                Session <Text weight="semibold">{sessionId}</Text>
              </Caption1>
            )}
            {startedAt && (
              <Caption1 className={styles.nums}>
                Started <Text weight="semibold">{startedAt}</Text>
              </Caption1>
            )}
            {completedAt && (
              <Caption1 className={styles.nums}>
                Completed <Text weight="semibold">{completedAt}</Text>
              </Caption1>
            )}
            {usageParts.length === 0 && (
              <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>Token usage unavailable</Caption1>
            )}
            {usageParts.length > 0 && (
              <Caption1 className={styles.nums}>
                {usageParts.map((part, index) => (
                  <span key={part.label}>
                    {index > 0 ? " · " : ""}
                    <span className={styles.usageNumeral}>{part.value.toLocaleString()}</span>
                    {` ${part.label}`}
                  </span>
                ))}
                {" tokens"}
              </Caption1>
            )}
          </div>

          {runError && (
            <div className={styles.errorBanner} role="alert">
              <Text size={300} weight="semibold">
                Run error
              </Text>
              <Caption1>{runError}</Caption1>
            </div>
          )}

          <div className={styles.output}>
            {output ? (
              <MarkdownContent text={output} />
            ) : (
              <Caption1>{status === "completed" ? "(No output returned)" : "No output yet."}</Caption1>
            )}
          </div>
          <div>
            <Button as="a" href="#agents" appearance="subtle" size="small" className={styles.retryBtn}>
              Back to Agents
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
