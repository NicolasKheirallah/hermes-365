import {
  Badge,
  Button,
  Caption1,
  Input,
  makeStyles,
  Skeleton,
  SkeletonItem,
  Text,
  tokens,
} from "@fluentui/react-components";
import { AlertRegular } from "@fluentui/react-icons";
import { EmptyState, PageHeader } from "@hermes365/ui";
import { useMemo, useState } from "react";
import type { AuditEventDto, Hermes365ApiClient } from "../api/client.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
    padding: "24px clamp(16px, 4vw, 32px) 32px",
    maxWidth: "960px",
    "@media (min-width: 1600px)": {
      maxWidth: "none",
      paddingTop: "16px",
      gap: "16px",
    },
    margin: "0 auto",
  },
  list: {
    display: "flex",
    flexDirection: "column",
  },
  row: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "10px 10px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    gap: "12px",
  },
  banner: {
    padding: "10px 12px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteRedBackground1,
    border: `1px solid ${tokens.colorPaletteRedBorderActive}`,
    display: "flex",
    flexDirection: "column",
    gap: "4px",
  },
  bannerRow: {
    display: "flex",
    gap: "8px",
    alignItems: "center",
    flexWrap: "wrap",
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  mono: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: "12px",
    fontVariantNumeric: "tabular-nums",
  },
  actionBtn: {
    minHeight: "44px",
  },
  controls: {
    display: "flex",
    gap: "12px",
    alignItems: "center",
    flexWrap: "wrap",
  },
  filterInput: {
    flex: "1 1 220px",
    maxWidth: "380px",
    width: "100%",
    minWidth: 0,
    minHeight: "44px",
    "& input": { minHeight: "44px" },
  },
  tab: {
    minHeight: "44px",
  },
  detailsSummary: {
    minHeight: "44px",
    lineHeight: "44px",
    cursor: "pointer",
  },
  nums: {
    fontVariantNumeric: "tabular-nums",
  },
  // Mount stagger: fade + 6px rise, transform/opacity only, fill backwards so
  // the from-state applies during each row's delay. Delay lives in classes
  // (never inline) so the reduced-motion guard can zero duration AND delay.
  mountIn: {
    animationName: {
      from: { opacity: 0, transform: "translateY(6px)" },
      to: { opacity: 1, transform: "translateY(0px)" },
    },
    animationDuration: "200ms",
    animationTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    animationFillMode: "backwards",
    "@media (prefers-reduced-motion: reduce)": { animationDuration: "0ms" },
  },
  mountIn40: {
    animationDelay: "40ms",
    "@media (prefers-reduced-motion: reduce)": { animationDelay: "0ms", animationDuration: "0ms" },
  },
  mountIn80: {
    animationDelay: "80ms",
    "@media (prefers-reduced-motion: reduce)": { animationDelay: "0ms", animationDuration: "0ms" },
  },
  mountIn120: {
    animationDelay: "120ms",
    "@media (prefers-reduced-motion: reduce)": { animationDelay: "0ms", animationDuration: "0ms" },
  },
});

export interface NotificationsViewProps {
  events: AuditEventDto[];
  api?: Hermes365ApiClient;
  loading?: boolean;
  /** Audit feed is owner-only server-side; non-owners see a restricted notice, not a false empty state. */
  restricted?: boolean;
}

export function NotificationsView({ events, api, loading = false, restricted = false }: NotificationsViewProps) {
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [outcomeFilter, setOutcomeFilter] = useState<string>("all");
  const [showAllEvents, setShowAllEvents] = useState(false);
  const styles = useStyles();
  const mountStagger = ["", styles.mountIn40, styles.mountIn80, styles.mountIn120];

  const outcomes = useMemo(() => {
    const present = new Set(events.map((ev) => ev.outcome));
    return ["allowed", "denied", "error"].filter((o) => present.has(o as AuditEventDto["outcome"]));
  }, [events]);

  const activeOutcome =
    outcomeFilter !== "all" && outcomes.includes(outcomeFilter as AuditEventDto["outcome"]) ? outcomeFilter : "all";
  const trimmedQuery = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    return events.filter((ev) => {
      if (activeOutcome !== "all" && ev.outcome !== activeOutcome) return false;
      if (!trimmedQuery) return true;
      return [ev.action, ev.target, ev.actorOid].join(" ").toLowerCase().includes(trimmedQuery);
    });
  }, [events, activeOutcome, trimmedQuery]);

  const clearFilters = () => {
    setQuery("");
    setOutcomeFilter("all");
    setShowAllEvents(false);
  };
  // Render cap: audit logs grow unbounded; first 50 rows paint immediately
  // and the rest behind an explicit user toggle (AT-safe expansion).
  const EVENT_CAP = 50;
  const visibleEvents = showAllEvents ? filtered : filtered.slice(0, EVENT_CAP);

  const exportCsv = () => {
    if (!api) return;
    setExportMsg(null);
    void api
      .exportAuditCsv()
      .then((blob) => {
        setExportMsg(null);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "hermes365-audit.csv";
        a.click();
        URL.revokeObjectURL(url);
      })
      .catch((e) => setExportMsg(e instanceof Error ? e.message : "Audit export failed."));
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Notifications"
        titleAccent="Notifications"
        subtitle="Chronological log of agent dispatches, approval decisions, and security events."
        actions={
          api ? (
            <Button
              size="small"
              appearance="outline"
              className={styles.actionBtn}
              disabled={events.length === 0}
              onClick={exportCsv}
            >
              Export Audit CSV
            </Button>
          ) : undefined
        }
      />
      {exportMsg && (
        <div role="alert" className={styles.banner}>
          <div className={styles.bannerRow}>
            <Text size={300} style={{ color: tokens.colorPaletteRedForeground1 }}>
              We couldn't export the audit log.
            </Text>
            <Button size="small" appearance="secondary" className={styles.actionBtn} onClick={exportCsv}>
              Try again
            </Button>
          </div>
          <details>
            <summary className={styles.detailsSummary}>Details</summary>
            <Caption1 className={styles.subtle}>{exportMsg}</Caption1>
          </details>
        </div>
      )}

      {loading ? (
        <div
          role="status"
          aria-label="Loading notifications"
          style={{ display: "flex", flexDirection: "column", gap: "8px" }}
        >
          {[0, 1, 2, 3].map((n) => (
            <Skeleton key={`notification-skeleton-${n}`} aria-hidden="true">
              <SkeletonItem style={{ height: "48px", width: "100%" }} />
            </Skeleton>
          ))}
          <Caption1 className={styles.subtle}>Loading notifications…</Caption1>
        </div>
      ) : restricted ? (
        <EmptyState
          icon={<AlertRegular />}
          title="Activity is visible to owners only"
          description="Your role can run agents and review work, but the audit feed is restricted to workspace owners. Ask an owner to show you this history."
        />
      ) : events.length === 0 ? (
        <EmptyState
          icon={<AlertRegular />}
          title="No notifications yet"
          description="Agent dispatches, approval decisions, and security events appear here automatically as your workspace runs. Nothing to do until the first event lands."
        />
      ) : (
        <>
          <div className={styles.controls}>
            {/* Outcome FILTER (one list, re-filtered in place) — pressed-
                button group, not tabs: no per-outcome tabpanel exists. */}
            {/* biome-ignore lint/a11y/useSemanticElements: filter button group — fieldset would imply form semantics these toggles don't carry */}
            <div role="group" aria-label="Filter by outcome" style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              <Button
                size="small"
                appearance={activeOutcome === "all" ? "primary" : "outline"}
                aria-pressed={activeOutcome === "all"}
                className={styles.tab}
                onClick={() => {
                  setOutcomeFilter("all");
                  setShowAllEvents(false);
                }}
              >
                All
              </Button>
              {outcomes.map((outcome) => (
                <Button
                  key={outcome}
                  size="small"
                  appearance={activeOutcome === outcome ? "primary" : "outline"}
                  aria-pressed={activeOutcome === outcome}
                  className={styles.tab}
                  onClick={() => {
                    setOutcomeFilter(outcome);
                    setShowAllEvents(false);
                  }}
                >
                  {outcome.charAt(0).toUpperCase() + outcome.slice(1)}
                </Button>
              ))}
            </div>
            <Input
              className={styles.filterInput}
              aria-label="Filter notifications"
              placeholder="Filter by action, target, or actor…"
              value={query}
              onChange={(_ev, data) => {
                setQuery(data.value);
                setShowAllEvents(false);
              }}
            />
          </div>
          <Caption1 role="status" className={`${styles.subtle} ${styles.nums}`}>
            {filtered.length} of {events.length} events shown
          </Caption1>
          {(trimmedQuery || activeOutcome !== "all") && (
            <Button appearance="subtle" size="small" className={styles.actionBtn} onClick={clearFilters}>
              Clear filters
            </Button>
          )}
          {filtered.length === 0 ? (
            <EmptyState
              icon={<AlertRegular />}
              title="No matching notifications"
              description={`No events match ${
                [
                  trimmedQuery ? `“${query.trim()}”` : null,
                  activeOutcome !== "all" ? `the ${activeOutcome} outcome` : null,
                ]
                  .filter(Boolean)
                  .join(" and ") || "these filters"
              }. Try a different search or outcome, or clear the filters to see the full log.`}
              action={
                <Button appearance="secondary" size="small" className={styles.actionBtn} onClick={clearFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <div className={styles.list} id="notifications-event-list">
              {visibleEvents.map((ev, index) => (
                <div key={ev.id} className={`${styles.row} ${styles.mountIn} ${mountStagger[index % 4]}`}>
                  <div style={{ minWidth: 0 }}>
                    <Text weight="semibold" size={300} style={{ overflowWrap: "anywhere" }}>
                      {ev.action}
                    </Text>
                    <div>
                      <Caption1
                        className={styles.subtle}
                        style={{ overflowWrap: "anywhere" }}
                        title={`Actor ${ev.actorOid} · Correlation ${ev.correlationId}`}
                      >
                        {ev.target} · actor {ev.actorOid.slice(0, 8)} · correlation {ev.correlationId.slice(0, 8)}
                      </Caption1>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "8px", alignItems: "center", flexShrink: 0 }}>
                    <Badge
                      appearance="tint"
                      color={ev.outcome === "allowed" ? "success" : "danger"}
                      size="small"
                      title={`Outcome: ${ev.outcome}`}
                    >
                      {ev.outcome}
                    </Badge>
                    <span className={`${styles.mono} ${styles.subtle}`}>{new Date(ev.createdAt).toLocaleString()}</span>
                  </div>
                </div>
              ))}
              {filtered.length > EVENT_CAP && (
                <Button
                  appearance="subtle"
                  size="small"
                  className={styles.actionBtn}
                  aria-expanded={showAllEvents}
                  aria-controls="notifications-event-list"
                  onClick={() => setShowAllEvents((v) => !v)}
                >
                  {showAllEvents
                    ? `Show less (first ${EVENT_CAP} of ${filtered.length})`
                    : `Show all ${filtered.length} events (${EVENT_CAP} shown)`}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
