import {
  Badge,
  Button,
  Caption1,
  Input,
  makeStyles,
  Skeleton,
  SkeletonItem,
  Subtitle2,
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
    fontWeight: tokens.fontWeightSemibold,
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
    minHeight: "44px",
  },
  wrapAnywhere: {
    overflowWrap: "anywhere",
    minWidth: 0,
  },
  capitalize: {
    textTransform: "capitalize",
  },
  riskBadge: {
    textTransform: "capitalize",
    flexShrink: 0,
  },
  expiredNote: {
    flex: "1 1 220px",
    minWidth: 0,
  },
  denyInput: {
    minHeight: "44px",
  },
  denyLabel: {
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
  },
  detailsSummary: {
    minHeight: "44px",
    display: "flex",
    alignItems: "center",
    cursor: "pointer",
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "2px",
    },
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
  retry: {
    item: ApprovalRequest;
    decision: "approved" | "denied";
    reason: string;
    choice?: "once" | "session" | "always" | "deny";
  } | null;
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
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      document
        .getElementById(`approval-${deepLinkApprovalId}`)
        ?.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
      focusPageHeading();
    });
    const timer = window.setTimeout(() => setHighlightedId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [deepLinkApprovalId, approvals, focusPageHeading]);
  const [recentDecisions, setRecentDecisions] = useState<AuditEventDto[]>([]);
  const [recentDecisionsLoading, setRecentDecisionsLoading] = useState(true);
  const [recentDecisionsFailed, setRecentDecisionsFailed] = useState(false);

  // Decision history is supplementary: a failed audit fetch leaves the
  // pending queue untouched and the section simply absent.
  const loadRecentDecisions = useCallback(async () => {
    setRecentDecisionsFailed(false);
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
      setRecentDecisionsFailed(true);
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

  const [approveChoice, setApproveChoice] = useState<"once" | "session" | "always">("once");

  const decide = async (
    item: ApprovalRequest,
    decision: "approved" | "denied",
    reason: string,
    choice?: "once" | "session" | "always" | "deny",
  ) => {
    setBusyId(item.id);
    setError(null);
    try {
      await api.decideApproval(item.id, {
        decision,
        nonce: item.nonce,
        reason,
        choice: choice ?? (item.gatewayChoices.length > 0 ? (decision === "denied" ? "deny" : "once") : undefined),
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
          retry: { item, decision, reason, choice },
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

  // Cancelling unmounts the Cancel button with the confirm box; without
  // this, focus drops to <body>. Return it to the row's Approve/Deny button.
  const cancelPendingAndRefocus = (item: ApprovalRequest, decision: "approved" | "denied") => {
    cancelPending();
    requestAnimationFrame(() => {
      document
        .getElementById(decision === "approved" ? `approval-approve-${item.id}` : `approval-deny-${item.id}`)
        ?.focus();
    });
  };

  const confirmPending = (item: ApprovalRequest) => {
    if (pendingDecision === "denied") {
      void decide(item, "denied", denyReason.trim(), "deny");
    } else {
      void decide(item, "approved", APPROVE_REASON, approveChoice);
    }
    cancelPending();
  };

  const startApprove = (item: ApprovalRequest, choice: "once" | "session" | "always") => {
    setApproveChoice(choice);
    if (highRisk(item)) {
      setPendingId(item.id);
      setPendingDecision("approved");
      setDenyReason("");
    } else {
      void decide(item, "approved", APPROVE_REASON, choice);
    }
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
                onClick={() =>
                  error.retry &&
                  void decide(error.retry.item, error.retry.decision, error.retry.reason, error.retry.choice)
                }
              >
                Try again
              </Button>
            )}
          </div>
          {error.detail && (
            <details>
              <summary className={styles.detailsSummary}>Details</summary>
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
            // biome-ignore lint/a11y/useSemanticElements: filter button group (one list re-filtered in place, not tabs — no per-tier tabpanel); fieldset would imply form semantics these toggles don't carry.
            <div role="group" aria-label="Filter by risk" style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              <Button
                size="small"
                appearance={activeRiskFilter === "all" ? "primary" : "outline"}
                aria-pressed={activeRiskFilter === "all"}
                className={styles.tab}
                onClick={() => setRiskFilter("all")}
              >
                All
              </Button>
              {riskTiers.map((tier) => (
                <Button
                  key={tier}
                  size="small"
                  appearance={activeRiskFilter === tier ? "primary" : "outline"}
                  aria-pressed={activeRiskFilter === tier}
                  className={styles.tab}
                  onClick={() => setRiskFilter(tier)}
                >
                  {tier.charAt(0).toUpperCase() + tier.slice(1)}
                </Button>
              ))}
            </div>
          )}
          {filteredApprovals.length === 0 ? (
            <Caption1 className={styles.subtle} role="status">
              No {activeRiskFilter}-risk approvals waiting. Choose All to see the whole queue.
            </Caption1>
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
                        <Text
                          weight="semibold"
                          size={300}
                          className={styles.wrapAnywhere}
                          role="heading"
                          aria-level={2}
                        >
                          {item.summary}
                        </Text>
                        <Badge
                          appearance="tint"
                          color={risky ? "danger" : "warning"}
                          size="small"
                          className={styles.riskBadge}
                          title={`Risk level: ${item.riskLevel}`}
                        >
                          {item.riskLevel}
                        </Badge>
                      </div>
                      <Caption1 className={`${styles.subtle} ${styles.wrapAnywhere}`}>
                        {item.profileSlug} · {item.actionType}
                      </Caption1>
                      <div className={styles.targetBox}>
                        <Caption1 className={styles.targetLabel}>Will act on</Caption1>
                        <Text size={300} className={styles.mono}>
                          {item.resourceTarget}
                        </Text>
                      </div>
                      <Caption1 className={`${styles.subtle} ${styles.nums} ${styles.wrapAnywhere}`}>
                        Run {item.runId} · Requested {new Date(item.createdAt).toLocaleString()} · Expires{" "}
                        {new Date(item.expiresAt).toLocaleString()}
                        {expired && <span className={styles.expired}> · Expired</span>}
                      </Caption1>
                      {expanded && (
                        <Caption1 id={`approval-details-${item.id}`} className={`${styles.subtle} ${styles.mono}`}>
                          Requested by {item.requestedBy} · Status {item.status} · Payload{" "}
                          {item.payloadHash.slice(0, 12)}…
                          {item.command && (
                            <>
                              <br />
                              Command: {item.command}
                            </>
                          )}
                          {item.description && item.description !== item.summary && (
                            <>
                              <br />
                              {item.description}
                            </>
                          )}
                        </Caption1>
                      )}

                      {pending && pendingDecision === "denied" && (
                        <div className={styles.confirmBox}>
                          <label htmlFor={`approval-deny-reason-${item.id}`} className={styles.denyLabel}>
                            Why are you denying this? (required)
                          </label>
                          <Caption1 id={`approval-deny-help-${item.id}`} className={styles.subtle}>
                            Your reason is recorded with the decision so the agent and reviewers can see it.
                          </Caption1>
                          <Input
                            id={`approval-deny-reason-${item.id}`}
                            required
                            className={styles.denyInput}
                            aria-label={`Reason for denying: ${item.summary}`}
                            aria-describedby={`approval-deny-help-${item.id}`}
                            placeholder="Short reason (required)"
                            value={denyReason}
                            autoFocus
                            onChange={(_ev, d) => setDenyReason(d.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && denyReason.trim()) {
                                e.preventDefault();
                                confirmPending(item);
                              }
                            }}
                          />
                          <div className={styles.confirmActions}>
                            <Button
                              size="small"
                              appearance="subtle"
                              className={styles.actionBtn}
                              onClick={() => cancelPendingAndRefocus(item, "denied")}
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
                          {item.gatewayChoices.length > 0 && (
                            <fieldset
                              style={{
                                display: "flex",
                                gap: "6px",
                                flexWrap: "wrap",
                                border: 0,
                                margin: 0,
                                padding: 0,
                              }}
                              aria-label="Approval scope"
                            >
                              {(["once", "session", "always"] as const)
                                .filter((c) => item.gatewayChoices.includes(c))
                                .map((c) => (
                                  <Button
                                    key={c}
                                    size="small"
                                    appearance={approveChoice === c ? "primary" : "secondary"}
                                    aria-pressed={approveChoice === c}
                                    onClick={() => setApproveChoice(c)}
                                  >
                                    {c === "once"
                                      ? "Approve once"
                                      : c === "session"
                                        ? "For this session"
                                        : "Always approve"}
                                  </Button>
                                ))}
                            </fieldset>
                          )}
                          <Caption1 className={styles.subtle}>
                            {item.profileSlug} will run “{item.actionType}” on the target above. The decision is
                            recorded and synced to Teams and Web.
                          </Caption1>
                          <div className={styles.confirmActions}>
                            <Button
                              size="small"
                              appearance="subtle"
                              className={styles.actionBtn}
                              autoFocus
                              onClick={() => cancelPendingAndRefocus(item, "approved")}
                            >
                              Cancel
                            </Button>
                            <Button
                              size="small"
                              appearance="primary"
                              className={styles.actionBtn}
                              icon={<CheckmarkRegular />}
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
                        aria-controls={`approval-details-${item.id}`}
                        aria-label={`${expanded ? "Hide details for" : "Show details for"} ${item.summary}`}
                        onClick={() => {
                          setHighlightedId(null);
                          setExpandedId(expanded ? null : item.id);
                        }}
                      >
                        {expanded ? "Hide details" : "Details"}
                      </Button>
                      {expired && !pending && (
                        <Caption1 role="status" className={`${styles.subtle} ${styles.expiredNote}`}>
                          Expired: this request can no longer be approved or denied. Ask the agent to request it again
                          if the work is still needed.
                        </Caption1>
                      )}
                      {!pending && !expired && (
                        <>
                          <Button
                            id={`approval-deny-${item.id}`}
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
                          {item.gatewayChoices.includes("session") && (
                            <Button
                              size="small"
                              appearance="secondary"
                              className={styles.actionBtn}
                              icon={<CheckmarkRegular />}
                              disabled={busyId === item.id}
                              aria-label={`Approve for session: ${item.summary} on ${item.resourceTarget}`}
                              onClick={() => startApprove(item, "session")}
                            >
                              Session
                            </Button>
                          )}
                          {item.gatewayChoices.includes("always") && (
                            <Button
                              size="small"
                              appearance="secondary"
                              className={styles.actionBtn}
                              icon={<CheckmarkRegular />}
                              disabled={busyId === item.id}
                              aria-label={`Always approve: ${item.summary} on ${item.resourceTarget}`}
                              onClick={() => startApprove(item, "always")}
                            >
                              Always
                            </Button>
                          )}
                          <Button
                            id={`approval-approve-${item.id}`}
                            appearance="primary"
                            size="small"
                            className={styles.actionBtn}
                            icon={<CheckmarkRegular />}
                            disabled={busyId === item.id}
                            aria-label={`Approve: ${item.summary} on ${item.resourceTarget}`}
                            onClick={() => startApprove(item, "once")}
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
                      <Caption1 className={`${styles.subtle} ${styles.wrapAnywhere}`} block title={evt.target}>
                        {evt.target}
                      </Caption1>
                    )}
                  </div>
                  <div className={styles.historyMeta}>
                    <span className={styles.outcomeItem}>
                      <span className={`${styles.outcomeDot} ${dotClass}`} aria-hidden="true" />
                      <Caption1 className={`${styles.subtle} ${styles.capitalize}`}>{evt.outcome}</Caption1>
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
      ) : (
        <section className={styles.historySection}>
          <Subtitle2 as="h2" className={styles.sectionTitle}>
            Recently decided
          </Subtitle2>
          <Caption1 className={styles.subtle} role="status">
            {recentDecisionsFailed
              ? "Couldn’t load recent decisions. The pending queue above is unaffected."
              : "No decisions recorded yet. Completed approvals and denials will appear here."}
          </Caption1>
        </section>
      )}
    </div>
  );
}
