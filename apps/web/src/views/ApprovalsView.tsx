import {
  Badge,
  Button,
  Caption1,
  Input,
  makeStyles,
  Skeleton,
  SkeletonItem,
  Subtitle2,
  Tab,
  TabList,
  Text,
  tokens,
} from "@fluentui/react-components";
import { CheckmarkRegular, DismissRegular, ShieldCheckmarkRegular } from "@fluentui/react-icons";
import type { ApprovalRequest } from "@hermes365/contracts";
import { EmptyState, PageHeader } from "@hermes365/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, type AuditEventDto, type Hermes365ApiClient } from "../api/client.js";

const APPROVE_REASON = "Decided in Hermes 365 workspace";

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
    alignItems: "center",
    justifyContent: "space-between",
    gap: "16px",
    padding: "12px 10px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    flexWrap: "wrap",
  },
  highlightedRow: {
    outline: `2px solid ${tokens.colorBrandStroke1}`,
    outlineOffset: "2px",
  },
  main: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    minWidth: 0,
    flex: "1 1 320px",
  },
  titleRow: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    flexWrap: "wrap",
  },
  targetBox: {
    maxWidth: "960px",
    marginTop: "8px",
    padding: "8px 10px",
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    display: "flex",
    flexDirection: "column",
    gap: "2px",
  },
  targetLabel: {
    color: tokens.colorNeutralForeground3,
    fontWeight: 600,
  },
  confirmBox: {
    marginTop: "10px",
    padding: "10px 12px",
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    display: "flex",
    flexDirection: "column",
    gap: "8px",
  },
  confirmActions: {
    display: "flex",
    gap: "8px",
    flexWrap: "wrap",
    justifyContent: "flex-end",
  },
  actions: {
    display: "flex",
    gap: "8px",
    alignItems: "center",
    flexWrap: "wrap",
  },
  actionBtn: {
    minHeight: "44px",
  },
  denyBtn: {
    color: tokens.colorPaletteRedForeground1,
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
  expired: {
    color: tokens.colorPaletteRedForeground1,
    fontWeight: 600,
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  mono: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: "12px",
    overflowWrap: "anywhere",
  },
  nums: {
    fontVariantNumeric: "tabular-nums",
  },
  tab: {
    minHeight: "36px",
  },
  historySection: {
    display: "flex",
    flexDirection: "column",
    gap: "8px",
  },
  sectionTitle: {
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase200,
    lineHeight: "16px",
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    color: tokens.colorNeutralForeground2,
  },
  historyList: {
    display: "flex",
    flexDirection: "column",
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  historyRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    padding: "8px 10px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    flexWrap: "wrap",
  },
  historyMain: {
    minWidth: 0,
  },
  historyMeta: {
    display: "flex",
    gap: "10px",
    alignItems: "center",
    flexShrink: 0,
    flexWrap: "wrap",
  },
  outcomeItem: {
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    flexShrink: 0,
  },
  outcomeDot: {
    width: "7px",
    height: "7px",
    borderRadius: "50%",
    flexShrink: 0,
  },
  dotSuccess: { backgroundColor: tokens.colorPaletteGreenForeground1 },
  dotDanger: { backgroundColor: tokens.colorPaletteRedForeground1 },
  dotWarning: { backgroundColor: tokens.colorPaletteMarigoldForeground1 },
  dotNeutral: { backgroundColor: tokens.colorNeutralForeground3 },
});

// Replicated from HomeView's activity mapping (same labels/tone rules,
// kept local so this view does not depend on HomeView internals).
const ACTION_LABELS: Record<string, string> = {
  "approval.approved": "Approved",
  "approval.denied": "Denied",
  "approval.decide": "Approval decided",
  "approval.created": "Approval requested",
  "approval.requested": "Approval requested",
  "approval.forward_dead_letter": "Approval forwarding failed",
  "authz.role_denied": "Access denied",
  "message_extension.convert": "Message converted",
  "message_extension.decision_recorded": "Decision recorded from Teams",
  "message_extension.task_created": "Task created from Teams",
  "project.import_hermes": "Project imported",
  "project.proposal_issue": "Proposal issued",
  "project.provision_from_proposal": "Project provisioned",
  "run.clarify": "Clarification requested",
  "run.create": "Run started",
  "skill.install": "Skill installed",
  "system.backup": "Backup created",
  "system.restore_staged": "Restore staged",
  "teams.activity": "Teams activity sent",
};

function humanizeAction(action: string): string {
  const mapped = ACTION_LABELS[action];
  if (mapped) return mapped;
  const words = action.replace(/[._]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : action;
}

type OutcomeTone = "success" | "danger" | "warning" | "neutral";

function outcomeTone(outcome: string): OutcomeTone {
  if (outcome === "allowed" || outcome === "approved" || outcome === "success") return "success";
  if (outcome === "denied" || outcome === "failed" || outcome === "error" || outcome === "rejected") return "danger";
  if (outcome === "pending" || outcome === "recorded") return "warning";
  return "neutral";
}

// Successful decisions only: the server emits approval.approved/denied
// (outcome "allowed") for recorded decisions; approval.decide+denied events
// are FAILED attempts and must not pose as decisions in this history.
const APPROVAL_DECISION_ACTIONS = new Set(["approval.approved", "approval.denied"]);

interface DecisionError {
  headline: string;
  detail: string | null;
  retry: { item: ApprovalRequest; decision: "approved" | "denied"; reason: string } | null;
}

export interface ApprovalsViewProps {
  approvals: ApprovalRequest[];
  api: Hermes365ApiClient;
  onChanged: () => void;
  loading?: boolean;
  /** Approval id from a Teams card deep link (/app/approvals/<id>), if any. */
  deepLinkApprovalId?: string | null;
}

export function ApprovalsView({ approvals, api, onChanged, loading = false, deepLinkApprovalId }: ApprovalsViewProps) {
  const styles = useStyles();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<DecisionError | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [pendingDecision, setPendingDecision] = useState<"approved" | "denied" | null>(null);
  const [denyReason, setDenyReason] = useState("");
  const pageRef = useRef<HTMLDivElement | null>(null);
  // The Confirm/Deny button unmounts with its row on success. Without this,
  // focus drops to <body> (measured in e2e). Land on the stable page heading.
  const focusPageHeading = useCallback(() => {
    requestAnimationFrame(() => {
      const heading = pageRef.current?.querySelector("h1");
      if (heading instanceof HTMLElement) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
    });
  }, []);
  const [riskFilter, setRiskFilter] = useState<string>("all");
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const deepLinkHandledRef = useRef<string | null>(null);
  // Teams card deep links (/app/approvals/<id>): once the pending list
  // contains the linked approval, expand + scroll to + outline it (once —
  // later refreshes must not yank the scroll position back). An id that was
  // already decided simply lands on the list; its outcome is recorded in
  // Recent decisions below.
  useEffect(() => {
    if (!deepLinkApprovalId || deepLinkHandledRef.current === deepLinkApprovalId) return;
    if (!approvals.some((a) => a.id === deepLinkApprovalId)) return;
    deepLinkHandledRef.current = deepLinkApprovalId;
    setExpandedId(deepLinkApprovalId);
    setHighlightedId(deepLinkApprovalId);
    requestAnimationFrame(() => {
      document.getElementById(`approval-${deepLinkApprovalId}`)?.scrollIntoView({ block: "center" });
      focusPageHeading();
    });
    const timer = window.setTimeout(() => setHighlightedId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [deepLinkApprovalId, approvals, focusPageHeading]);
  const [recentDecisions, setRecentDecisions] = useState<AuditEventDto[]>([]);
  const [recentDecisionsLoading, setRecentDecisionsLoading] = useState(true);

  // Decision history is supplementary: a failed audit fetch leaves the
  // pending queue untouched and the section simply absent.
  const loadRecentDecisions = useCallback(async () => {
    try {
      const events = await api.listAuditEvents();
      const decided = events
        .filter(
          (evt) => APPROVAL_DECISION_ACTIONS.has(evt.action) && (evt.outcome === "allowed" || evt.outcome === "denied"),
        )
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, 5);
      setRecentDecisions(decided);
    } catch {
      setRecentDecisions([]);
    } finally {
      setRecentDecisionsLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadRecentDecisions();
  }, [loadRecentDecisions]);

  const riskTiers = ["high", "critical"].filter((tier) => approvals.some((item) => item.riskLevel === tier));
  const showRiskFilter = approvals.length > 2 && riskTiers.length > 0;
  const activeRiskFilter =
    showRiskFilter && riskFilter !== "all" && riskTiers.includes(riskFilter) ? riskFilter : "all";
  const filteredApprovals =
    activeRiskFilter === "all" ? approvals : approvals.filter((item) => item.riskLevel === activeRiskFilter);

  const decide = async (item: ApprovalRequest, decision: "approved" | "denied", reason: string) => {
    setBusyId(item.id);
    setError(null);
    try {
      await api.decideApproval(item.id, {
        decision,
        nonce: item.nonce,
        reason,
      });
      onChanged();
      focusPageHeading();
      void loadRecentDecisions();
    } catch (err) {
      if (err instanceof ApiError && err.code === "APPROVAL_FORWARD_PENDING") {
        setError({
          headline:
            "Decision recorded, but forwarding to Hermes failed. It will retry automatically. The run may take a moment to resume.",
          detail: null,
          retry: null,
        });
        onChanged();
        focusPageHeading();
        void loadRecentDecisions();
      } else {
        setError({
          headline: "We couldn't record that decision.",
          detail: err instanceof Error ? err.message : "Approval action failed",
          retry: { item, decision, reason },
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const cancelPending = () => {
    setPendingId(null);
    setPendingDecision(null);
    setDenyReason("");
  };

  const confirmPending = (item: ApprovalRequest) => {
    if (pendingDecision === "denied") {
      void decide(item, "denied", denyReason.trim());
    } else {
      void decide(item, "approved", APPROVE_REASON);
    }
    cancelPending();
  };

  const highRisk = (item: ApprovalRequest) => item.riskLevel === "high" || item.riskLevel === "critical";

  return (
    <div className={styles.page} ref={pageRef}>
      <PageHeader
        title={`Approvals (${approvals.length})`}
        titleAccent="Approvals"
        subtitle="Consequential agent actions pause here until approved. Decisions sync across Teams and Web."
      />

      {error && (
        <div role="alert" className={styles.banner}>
          <div className={styles.bannerRow}>
            <Text size={300} style={{ color: tokens.colorPaletteRedForeground1 }}>
              {error.headline}
            </Text>
            {error.retry && (
              <Button
                size="small"
                appearance="secondary"
                className={styles.actionBtn}
                disabled={busyId === error.retry.item.id}
                onClick={() => error.retry && void decide(error.retry.item, error.retry.decision, error.retry.reason)}
              >
                Try again
              </Button>
            )}
          </div>
          {error.detail && (
            <details>
              <summary>Details</summary>
              <Caption1 className={styles.subtle}>{error.detail}</Caption1>
            </details>
          )}
        </div>
      )}

      {busyId && (
        <Caption1 role="status" className={styles.subtle}>
          Recording your decision…
        </Caption1>
      )}

      {loading ? (
        <div
          role="status"
          aria-label="Loading approvals"
          style={{ display: "flex", flexDirection: "column", gap: "8px" }}
        >
          {[0, 1, 2].map((n) => (
            <Skeleton key={`approval-skeleton-${n}`} aria-hidden="true">
              <SkeletonItem style={{ height: "72px", width: "100%" }} />
            </Skeleton>
          ))}
          <Caption1 className={styles.subtle}>Loading approvals…</Caption1>
        </div>
      ) : approvals.length === 0 ? (
        <EmptyState
          icon={<ShieldCheckmarkRegular />}
          title="All caught up"
          description="No consequential agent actions are waiting for your approval. New requests appear here and in Teams automatically. Nothing for you to do right now."
        />
      ) : (
        <>
          {showRiskFilter && (
            <TabList
              size="small"
              selectedValue={activeRiskFilter}
              onTabSelect={(_ev, data) => setRiskFilter(String(data.value))}
              aria-label="Filter by risk"
            >
              <Tab value="all" className={styles.tab}>
                All
              </Tab>
              {riskTiers.map((tier) => (
                <Tab key={tier} value={tier} className={styles.tab}>
                  {tier.charAt(0).toUpperCase() + tier.slice(1)}
                </Tab>
              ))}
            </TabList>
          )}
          {filteredApprovals.length === 0 ? (
            <Caption1 className={styles.subtle}>No {activeRiskFilter}-risk approvals waiting.</Caption1>
          ) : (
            <div className={styles.list}>
              {filteredApprovals.map((item) => {
                const expired = new Date(item.expiresAt).getTime() <= Date.now();
                const expanded = expandedId === item.id;
                const pending = pendingId === item.id;
                const risky = highRisk(item);
                return (
                  <div
                    key={item.id}
                    id={`approval-${item.id}`}
                    className={highlightedId === item.id ? `${styles.row} ${styles.highlightedRow}` : styles.row}
                  >
                    <div className={styles.main}>
                      <div className={styles.titleRow}>
                        <Text weight="semibold" size={300}>
                          {item.summary}
                        </Text>
                        <Badge
                          appearance="tint"
                          color={risky ? "danger" : "warning"}
                          size="small"
                          title={`Risk level: ${item.riskLevel}`}
                        >
                          {item.riskLevel}
                        </Badge>
                      </div>
                      <Caption1 className={styles.subtle}>
                        {item.profileSlug} · {item.actionType}
                      </Caption1>
                      <div className={styles.targetBox}>
                        <Caption1 className={styles.targetLabel}>Will act on</Caption1>
                        <Text size={300} className={styles.mono}>
                          {item.resourceTarget}
                        </Text>
                      </div>
                      <Caption1 className={`${styles.subtle} ${styles.nums}`}>
                        Run {item.runId} · Requested {new Date(item.createdAt).toLocaleString()} · Expires{" "}
                        {new Date(item.expiresAt).toLocaleString()}
                        {expired && <span className={styles.expired}> · Expired</span>}
                      </Caption1>
                      {expanded && (
                        <Caption1 className={`${styles.subtle} ${styles.mono}`}>
                          Requested by {item.requestedBy} · Status {item.status} · Payload{" "}
                          {item.payloadHash.slice(0, 12)}…
                        </Caption1>
                      )}

                      {pending && pendingDecision === "denied" && (
                        <div className={styles.confirmBox}>
                          <Text weight="semibold" size={300}>
                            Why are you denying this?
                          </Text>
                          <Caption1 className={styles.subtle}>
                            Your reason is recorded with the decision so the agent and reviewers can see it.
                          </Caption1>
                          <Input
                            aria-label={`Reason for denying: ${item.summary}`}
                            placeholder="Short reason (required)"
                            value={denyReason}
                            autoFocus
                            onChange={(_ev, d) => setDenyReason(d.value)}
                          />
                          <div className={styles.confirmActions}>
                            <Button
                              size="small"
                              appearance="subtle"
                              className={styles.actionBtn}
                              onClick={cancelPending}
                            >
                              Cancel
                            </Button>
                            <Button
                              size="small"
                              appearance="secondary"
                              className={`${styles.actionBtn} ${styles.denyBtn}`}
                              icon={<DismissRegular />}
                              disabled={!denyReason.trim() || busyId === item.id}
                              onClick={() => confirmPending(item)}
                            >
                              Confirm deny
                            </Button>
                          </div>
                        </div>
                      )}

                      {pending && pendingDecision === "approved" && (
                        <div className={styles.confirmBox}>
                          <Text weight="semibold" size={300}>
                            Approve this {item.riskLevel}-risk action?
                          </Text>
                          <Caption1 className={styles.subtle}>
                            {item.profileSlug} will run “{item.actionType}” on the target above. The decision is
                            recorded and synced to Teams and Web.
                          </Caption1>
                          <div className={styles.confirmActions}>
                            <Button
                              size="small"
                              appearance="subtle"
                              className={styles.actionBtn}
                              onClick={cancelPending}
                            >
                              Cancel
                            </Button>
                            <Button
                              size="small"
                              appearance="primary"
                              className={styles.actionBtn}
                              icon={<CheckmarkRegular />}
                              autoFocus
                              disabled={busyId === item.id}
                              onClick={() => confirmPending(item)}
                            >
                              Confirm approve
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className={styles.actions}>
                      <Button
                        appearance="outline"
                        size="small"
                        className={styles.actionBtn}
                        aria-expanded={expanded}
                        aria-label={`${expanded ? "Hide details for" : "Show details for"} ${item.summary}`}
                        onClick={() => {
                          setHighlightedId(null);
                          setExpandedId(expanded ? null : item.id);
                        }}
                      >
                        {expanded ? "Hide details" : "Details"}
                      </Button>
                      {expired && !pending && (
                        <Caption1 role="status" className={styles.subtle}>
                          Expired: this request can no longer be approved or denied. Ask the agent to request it again
                          if the work is still needed.
                        </Caption1>
                      )}
                      {!pending && !expired && (
                        <>
                          <Button
                            appearance="secondary"
                            size="small"
                            className={`${styles.actionBtn} ${styles.denyBtn}`}
                            icon={<DismissRegular />}
                            disabled={busyId === item.id}
                            aria-label={`Deny: ${item.summary} on ${item.resourceTarget}`}
                            onClick={() => {
                              setPendingId(item.id);
                              setPendingDecision("denied");
                              setDenyReason("");
                            }}
                          >
                            Deny
                          </Button>
                          <Button
                            appearance="primary"
                            size="small"
                            className={styles.actionBtn}
                            icon={<CheckmarkRegular />}
                            disabled={busyId === item.id}
                            aria-label={`Approve: ${item.summary} on ${item.resourceTarget}`}
                            onClick={() => {
                              if (risky) {
                                setPendingId(item.id);
                                setPendingDecision("approved");
                                setDenyReason("");
                              } else {
                                void decide(item, "approved", APPROVE_REASON);
                              }
                            }}
                          >
                            Approve
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {recentDecisionsLoading ? (
        <Caption1 role="status" className={styles.subtle}>
          Loading recent decisions…
        </Caption1>
      ) : recentDecisions.length > 0 ? (
        <section className={styles.historySection}>
          <Subtitle2 as="h2" className={styles.sectionTitle}>
            Recently decided
          </Subtitle2>
          <div className={styles.historyList}>
            {recentDecisions.map((evt) => {
              const tone = outcomeTone(evt.outcome);
              const dotClass =
                tone === "success"
                  ? styles.dotSuccess
                  : tone === "danger"
                    ? styles.dotDanger
                    : tone === "warning"
                      ? styles.dotWarning
                      : styles.dotNeutral;
              return (
                <div key={evt.id} className={styles.historyRow} title={evt.action}>
                  <div className={styles.historyMain}>
                    <Text weight="semibold" size={300} block truncate wrap={false}>
                      {humanizeAction(evt.action)}
                    </Text>
                    {evt.target && (
                      <Caption1 className={styles.subtle} block truncate wrap={false} title={evt.target}>
                        {evt.target}
                      </Caption1>
                    )}
                  </div>
                  <div className={styles.historyMeta}>
                    <span className={styles.outcomeItem}>
                      <span className={`${styles.outcomeDot} ${dotClass}`} aria-hidden="true" />
                      <Caption1 className={styles.subtle}>{evt.outcome}</Caption1>
                    </span>
                    <Caption1 className={`${styles.subtle} ${styles.nums}`}>
                      {new Date(evt.createdAt).toLocaleString()}
                    </Caption1>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}
