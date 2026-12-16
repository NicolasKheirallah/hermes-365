import {
  Avatar,
  Badge,
  Body1,
  Button,
  Caption1,
  makeStyles,
  mergeClasses,
  Spinner,
  Subtitle2,
  shorthands,
  Text,
  Textarea,
  tokens,
} from "@fluentui/react-components";
import {
  AddRegular,
  AppsRegular,
  ArrowClockwiseRegular,
  AttachRegular,
  BranchForkRegular,
  CheckmarkRegular,
  DeleteRegular,
  DismissRegular,
  EditRegular,
  HistoryRegular,
  LockClosedRegular,
  PanelRightRegular,
  PinRegular,
  SendRegular,
  SettingsRegular,
  StopRegular,
} from "@fluentui/react-icons";
import type { AgentProfile, RunEvent } from "@hermes365/contracts";
import { AgentIdentityChip, MarkdownContent, SERIF_ACCENT_FONT } from "@hermes365/ui";
import { useCallback, useEffect, useMemo, useRef, useState, type UIEvent } from "react";
import type { Hermes365ApiClient, SkillDto } from "../api/client.js";

interface ChatTurn {
  id: string;
  role: "user" | "agent";
  text: string;
  timestamp: string;
  runId?: string;
  streaming?: boolean;
  error?: string;
}

const useStyles = makeStyles({
  shell: {
    display: "flex",
    height: "100%",
    minHeight: 0,
    overflow: "hidden",
    position: "relative",
  },
  sessionsPane: {
    width: "min(248px, 78vw)",
    flexShrink: 1,
    minWidth: 0,
    borderRight: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
    transitionProperty: "transform, opacity",
    transitionDuration: "160ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    "@media (max-width: 760px)": {
      position: "absolute",
      left: 0,
      top: 0,
      bottom: 0,
      height: "100%",
      width: "min(300px, 86vw)",
      zIndex: 30,
      boxShadow: tokens.shadow16,
      borderRight: `1px solid ${tokens.colorNeutralStroke1}`,
    },
    "@media (prefers-reduced-motion: reduce)": {
      transitionDuration: "0ms",
    },
  },
  sessionsHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "12px 16px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    gap: "8px",
  },
  headerTextWrap: {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    minWidth: 0,
  },
  eyebrow: {
    color: tokens.colorBrandForeground1,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: "0.08em",
    fontSize: "11px",
    lineHeight: "16px",
    textTransform: "uppercase",
  },
  serifAccent: {
    fontFamily: SERIF_ACCENT_FONT,
    fontStyle: "italic",
    fontWeight: tokens.fontWeightRegular,
  },
  target44: {
    minHeight: "44px",
    ":disabled": { color: tokens.colorNeutralForeground3 },
  },
  tabular: {
    fontVariantNumeric: "tabular-nums",
  },
  countBadge: {
    fontVariantNumeric: "tabular-nums",
    flexShrink: 0,
  },
  filterWrap: {
    padding: "8px 12px",
  },
  textInput: {
    width: "100%",
    minHeight: "44px",
    padding: "8px 12px",
    borderRadius: tokens.borderRadiusSmall,
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "-1px",
    },
  },
  renameInput: {
    flex: 1,
    minWidth: 0,
    minHeight: "44px",
    padding: "8px 10px",
    borderRadius: tokens.borderRadiusSmall,
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase300,
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "-1px",
    },
  },
  sessionItem: {
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  sessionTitleButton: {
    flex: 1,
    minWidth: 0,
    minHeight: "44px",
    border: "none",
    background: "transparent",
    color: "inherit",
    textAlign: "left",
    cursor: "pointer",
    padding: "4px 2px",
    fontFamily: tokens.fontFamilyBase,
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "-2px",
      borderRadius: tokens.borderRadiusSmall,
    },
  },
  sessionTitleText: {
    display: "block",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
  },
  sessionMeta: {
    display: "block",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    fontVariantNumeric: "tabular-nums",
  },
  sessionAction: {
    minHeight: "44px",
    minWidth: "44px",
    flexShrink: 0,
  },
  dangerText: {
    color: tokens.colorPaletteRedForeground1,
  },
  contentHitButton: {
    display: "block",
    width: "100%",
    minHeight: "44px",
    textAlign: "left",
    border: "none",
    background: "transparent",
    color: "inherit",
    cursor: "pointer",
    padding: "8px 2px",
    fontFamily: tokens.fontFamilyBase,
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "-2px",
    },
  },
  contentSnippet: {
    display: "block",
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
    overflowWrap: "anywhere",
  },
  sessionsEmpty: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "16px 12px",
  },
  headerGroup: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    minWidth: 0,
    flexWrap: "wrap",
  },
  headerActions: {
    display: "flex",
    gap: "8px",
    alignItems: "center",
    flexWrap: "wrap",
  },
  sessionsList: {
    flex: 1,
    overflowY: "auto",
    padding: "6px",
    display: "flex",
    flexDirection: "column",
    gap: "2px",
  },
  sessionRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "6px",
    padding: "8px",
    minHeight: "52px",
    borderRadius: tokens.borderRadiusMedium,
    border: "none",
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground2,
    cursor: "pointer",
    textAlign: "left",
    width: "100%",
    boxSizing: "border-box",
    ":hover": {
      boxShadow: `inset 2px 0 0 0 ${tokens.colorBrandStroke1}`,
      color: tokens.colorNeutralForeground1,
    },
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "-2px",
    },
  },
  sessionRowActive: {
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: `inset 3px 0 0 0 ${tokens.colorBrandForeground1}`,
    color: tokens.colorNeutralForeground1,
    fontWeight: tokens.fontWeightSemibold,
  },
  main: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  header: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "12px 24px",
    minHeight: "60px",
    boxSizing: "border-box",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    gap: "12px",
    "@media (max-width: 640px)": {
      padding: "8px 12px",
    },
  },
  srOnly: {
    position: "absolute",
    width: "1px",
    height: "1px",
    padding: "0",
    margin: "-1px",
    overflow: "hidden",
    clip: "rect(0, 0, 0, 0)",
    whiteSpace: "nowrap",
    border: "0",
  },
  transcriptScroll: {
    flex: 1,
    overflowY: "auto",
    overscrollBehavior: "contain",
    scrollbarGutter: "stable",
    // Keyboard-scrollable region (tabIndex 0): sighted keyboard users must be
    // able to tab in and scroll earlier turns without a pointer.
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "-2px",
    },
    padding: "32px 24px 16px",
    "@media (max-width: 640px)": {
      padding: "20px 16px 12px",
    },
  },
  transcriptInner: {
    // Reading measure: the transcript/composer column intentionally stays
    // 820px at ultrawide, since long chat lines hurt readability; do not widen.
    maxWidth: "820px",
    margin: "0 auto",
    display: "flex",
    flexDirection: "column",
    gap: "24px",
    minHeight: "100%",
    fontVariantNumeric: "tabular-nums",
  },
  emptyHero: {
    margin: "auto",
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    textAlign: "left",
    gap: "12px",
    width: "100%",
    maxWidth: "620px",
    boxSizing: "border-box",
    padding: "32px 16px",
  },
  starterGrid: {
    display: "flex",
    flexDirection: "column",
    alignItems: "stretch",
    gap: "8px",
    marginTop: "16px",
    width: "100%",
  },
  starterButton: {
    justifyContent: "flex-start",
    minHeight: "44px",
    textAlign: "left",
    width: "100%",
    transitionProperty: "transform, opacity",
    transitionDuration: "160ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    ":hover": {
      transform: "translateX(2px)",
    },
    "@media (prefers-reduced-motion: reduce)": {
      transitionDuration: "0ms",
      ":hover": {
        transform: "none",
      },
    },
  },
  agentNameDisplay: {
    // An agent's name is data, not Hermes's voice: no italic accent here
    // (the accent is reserved; see DESIGN.md "Accent = Hermes's Voice").
    letterSpacing: "-0.01em",
    fontWeight: tokens.fontWeightRegular,
  },
  // Mount animation for chat turns: fade + 6px rise, transform/opacity
  // only. Fill backwards applies the from-state only while the 180ms run
  // plays; no transform persists afterwards. No loops, no delays.
  turnEnter: {
    animationName: {
      from: { opacity: 0, transform: "translateY(6px)" },
      to: { opacity: 1, transform: "translateY(0px)" },
    },
    animationDuration: "180ms",
    animationTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    animationFillMode: "backwards",
    "@media (prefers-reduced-motion: reduce)": { animationDuration: "0ms", animationDelay: "0ms" },
  },
  userTurnWrap: {
    alignSelf: "flex-end",
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    gap: "4px",
    maxWidth: "min(78%, 640px)",
    minWidth: 0,
  },
  userTurn: {
    maxWidth: "100%",
    boxSizing: "border-box",
    padding: "10px 16px",
    borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorNeutralForeground1,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
  },
  agentTurn: {
    alignSelf: "stretch",
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    padding: "4px 0",
    minWidth: 0,
  },
  agentTurnHeader: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    minWidth: 0,
  },
  agentTurnBody: {
    paddingLeft: "36px",
    minWidth: 0,
    overflowWrap: "anywhere",
    "@media (max-width: 640px)": {
      paddingLeft: "0px",
    },
  },
  streamSlot: {
    minHeight: "24px",
    marginTop: "8px",
    display: "flex",
    alignItems: "center",
    gap: "6px",
  },
  errorBox: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    padding: "12px 16px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteRedBackground1,
    border: `1px solid ${tokens.colorPaletteRedBorder1}`,
    color: tokens.colorPaletteRedForeground1,
  },
  errorBanner: {
    maxWidth: "820px",
    margin: "0 auto 12px",
    padding: "10px 14px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteRedBackground1,
    border: `1px solid ${tokens.colorPaletteRedBorder1}`,
    color: tokens.colorPaletteRedForeground1,
    display: "flex",
    alignItems: "center",
    gap: "12px",
    boxSizing: "border-box",
  },
  composerArea: {
    padding: "12px 24px 20px",
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    "@media (max-width: 640px)": {
      padding: "12px 16px 16px",
    },
  },
  composerInner: {
    position: "relative",
    maxWidth: "820px",
    margin: "0 auto",
  },
  composerCard: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "10px 12px 8px",
    borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    boxShadow: tokens.shadow4,
    transitionProperty: "transform, opacity",
    transitionDuration: "160ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    ":focus-within": {
      ...shorthands.borderColor(tokens.colorBrandStroke1),
      // B2: the textarea removes its own outline, so the card carries an
      // explicit 2px focus ring (inset) plus elevation while focused.
      boxShadow: `inset 0 0 0 2px ${tokens.colorStrokeFocus2}, ${tokens.shadow8}`,
      backgroundColor: tokens.colorNeutralBackground1,
    },
    "@media (prefers-reduced-motion: reduce)": {
      transitionDuration: "0ms",
    },
  },
  composerInput: {
    width: "100%",
    border: "none",
    outline: "none",
    resize: "none",
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase400,
    lineHeight: tokens.lineHeightBase400,
    minHeight: "44px",
    maxHeight: "160px",
    padding: "2px 4px",
    "::placeholder": {
      color: tokens.colorNeutralForeground3,
    },
  },
  composerFooter: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "8px",
    flexWrap: "wrap",
  },
  skillMenu: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: "100%",
    marginBottom: "8px",
    maxHeight: "260px",
    overflowY: "auto",
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusLarge,
    boxShadow: tokens.shadow16,
    padding: "6px",
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    zIndex: 20,
  },
  skillOption: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    width: "100%",
    minHeight: "44px",
    boxSizing: "border-box",
    textAlign: "left",
    padding: "7px 10px",
    borderRadius: tokens.borderRadiusMedium,
    border: "none",
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground1,
    cursor: "pointer",
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "-2px",
    },
  },
  skillOptionActive: {
    boxShadow: `inset 2px 0 0 0 ${tokens.colorBrandStroke1}`,
  },
  clarifyBar: {
    maxWidth: "820px",
    margin: "0 auto 10px",
    padding: "16px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorBrandStroke1}`,
    display: "flex",
    gap: "12px",
    alignItems: "flex-start",
    flexWrap: "wrap",
    boxSizing: "border-box",
  },
  clarifyTextWrap: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    flex: "1 1 220px",
    minWidth: 0,
  },
  inspector: {
    width: "min(340px, 88vw)",
    flexShrink: 1,
    minWidth: 0,
    borderLeft: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
    transitionProperty: "transform, opacity",
    transitionDuration: "160ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    "@media (max-width: 760px)": {
      position: "absolute",
      right: 0,
      top: 0,
      bottom: 0,
      height: "100%",
      width: "min(340px, 88vw)",
      zIndex: 30,
      boxShadow: tokens.shadow16,
      borderLeft: `1px solid ${tokens.colorNeutralStroke1}`,
    },
    "@media (prefers-reduced-motion: reduce)": {
      transitionDuration: "0ms",
    },
  },
  inspectorHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "12px 16px",
    gap: "8px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  inspectorBody: {
    flex: 1,
    overflowY: "auto",
    padding: "4px 16px 12px",
    display: "flex",
    flexDirection: "column",
    gap: "0px",
  },
  inspectorEmpty: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "16px 2px",
  },
  eventRow: {
    padding: "10px 2px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: "transparent",
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: "12px",
    lineHeight: tokens.lineHeightBase200,
    overflowWrap: "anywhere",
    fontVariantNumeric: "tabular-nums",
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  sessionNotice: {
    display: "block",
    marginBottom: "8px",
    padding: "0 4px",
  },
});

export interface ConversationViewProps {
  agent: AgentProfile;
  api: Hermes365ApiClient;
  initialPromptDraft?: string | null;
  onDraftConsumed?: () => void;
  onApprovalsUpdated: () => void;
  onChangeModel: (agent: AgentProfile) => void;
}

export function ConversationView({
  agent,
  api,
  initialPromptDraft,
  onDraftConsumed,
  onApprovalsUpdated,
  onChangeModel,
}: ConversationViewProps) {
  const styles = useStyles();
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  // Transcript windowing: only the latest N turns mount (each agent turn runs
  // a Markdown render); "Show earlier turns" expands by button — the AT-safe
  // pattern also used for capped board columns (role="log" completeness is
  // preserved via user-driven expansion, never by silent truncation).
  const [visibleTurnCount, setVisibleTurnCount] = useState(50);
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null);
  // Only follow the stream when the reader is already at (near) the bottom;
  // scrolling up to read earlier turns must not be yanked back on each delta.
  const stickToBottomRef = useRef(true);
  const handleTranscriptScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
  };
  // Spread onto the transcript region so its opening tag (with tabIndex for
  // keyboard scrolling) fits one line and the biome suppression above it
  // applies to the diagnostic line.
  const transcriptRegionProps = {
    role: "log",
    "aria-label": "Conversation transcript",
    onScroll: handleTranscriptScroll,
  } as const;
  // biome-ignore lint/correctness/useExhaustiveDependencies: trigger-only dependency, reset window when the agent changes; slug not read in body
  useEffect(() => {
    setVisibleTurnCount(50);
  }, [agent.slug]);
  const [sessions, setSessions] = useState<
    Array<{ id: string; title: string; pinned: boolean; archived: boolean; updatedAt?: string }>
  >([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsLoadFailed, setSessionsLoadFailed] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  // Profile token rollup from the durable ledger (owner endpoint; hidden on
  // any failure — supplementary context, never blocks the pane).
  const [profileTokenRollup, setProfileTokenRollup] = useState<{ total: number; runs: number; capped: boolean } | null>(
    null,
  );
  useEffect(() => {
    if (!sessionsOpen) return;
    let cancelled = false;
    api
      .getTokenUsageLedger({ profileSlug: agent.slug, limit: 500 })
      .then((res) => {
        if (cancelled) return;
        const total = res.runs.reduce((sum, r) => sum + r.totalTokens, 0);
        setProfileTokenRollup({ total, runs: res.runs.length, capped: res.runs.length >= 500 });
      })
      .catch(() => {
        if (!cancelled) setProfileTokenRollup(null);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionsOpen, api, agent.slug]);
  const [confirmingDeleteSessionId, setConfirmingDeleteSessionId] = useState<string | null>(null);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editSessionTitle, setEditSessionTitle] = useState("");
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (editingSessionId) renameInputRef.current?.focus();
  }, [editingSessionId]);
  const [sessionFilter, setSessionFilter] = useState("");
  const [contentHits, setContentHits] = useState<Array<{ sessionId: string; snippet: string }>>([]);
  const [searchingContent, setSearchingContent] = useState(false);
  const [contentSearchFailures, setContentSearchFailures] = useState(0);
  const [contentScanned, setContentScanned] = useState(0);
  const [contentTruncated, setContentTruncated] = useState(false);

  // Cross-session content search: server-side paged scan (100 sessions/page,
  // bounded concurrency server-side). The client walks up to 10 pages
  // (1000 sessions); truncated stays honest if that bound is hit.
  useEffect(() => {
    const q = sessionFilter.trim();
    if (!q || sessions.length === 0) {
      setContentHits([]);
      setSearchingContent(false);
      setContentSearchFailures(0);
      setContentScanned(0);
      setContentTruncated(false);
      return;
    }
    let cancelled = false;
    setSearchingContent(true);
    // Debounce keystrokes so intermediate prefixes don't start a scan.
    const debounce = setTimeout(() => {
      void (async () => {
        try {
          const hits: Array<{ sessionId: string; snippet: string }> = [];
          let failures = 0;
          let scanned = 0;
          let truncated = false;
          let offset = 0;
          for (let page = 0; page < 10; page++) {
            const res = await api.searchSessionContent(agent.slug, q, offset);
            if (cancelled) return;
            hits.push(...res.hits);
            failures += res.failures;
            scanned += res.scanned;
            if (res.nextOffset == null) {
              truncated = false;
              break;
            }
            truncated = true;
            offset = res.nextOffset;
          }
          if (cancelled) return;
          setContentHits(hits);
          setContentSearchFailures(failures);
          setContentScanned(scanned);
          setContentTruncated(truncated);
        } catch {
          if (cancelled) return;
          // Search itself failed: surface as an all-failed scan rather than
          // silently conflating it with "no matches".
          setContentHits([]);
          setContentSearchFailures(1);
          setContentScanned(0);
          setContentTruncated(false);
        } finally {
          if (!cancelled) setSearchingContent(false);
        }
      })();
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(debounce);
    };
  }, [sessionFilter, sessions.length, api, agent.slug]);
  const [activeSessionKey, setActiveSessionKey] = useState<string>(`h365:web:${agent.slug}`);
  const [sessionCreateNotice, setSessionCreateNotice] = useState<string | null>(null);
  const [attachedFiles, setAttachedFiles] = useState<Array<{ name: string; content: string }>>([]);
  const [prompt, setPrompt] = useState("");
  const [skills, setSkills] = useState<SkillDto[]>([]);
  const [skillsLoaded, setSkillsLoaded] = useState(false);
  const [skillsFailed, setSkillsFailed] = useState(false);
  const [skillMenuDismissed, setSkillMenuDismissed] = useState(false);
  const [activeSkillIndex, setActiveSkillIndex] = useState(0);
  const [steerText, setSteerText] = useState("");
  const [clarifyQuestion, setClarifyQuestion] = useState<string | null>(null);
  const [clarifyAnswer, setClarifyAnswer] = useState("");
  const [clarifyMeta, setClarifyMeta] = useState<{
    requestId?: string;
    executionGeneration?: number;
    choices?: string[];
    multiSelect?: boolean;
  } | null>(null);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const onActionFail = useCallback(
    (label: string) => (e: unknown) => {
      setActionError(e instanceof Error ? `${label}: ${e.message}` : label);
    },
    [],
  );
  const [streaming, setStreaming] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [runStatusText, setRunStatusText] = useState<string | null>(null);
  const [runStatusBusy, setRunStatusBusy] = useState(false);
  const [activeRunsForAgent, setActiveRunsForAgent] = useState<
    Array<{ runId: string; profileSlug: string; projectId: string | null; status: string; startedAt: string }>
  >([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally keyed by run id only, so it resets per-run status text; the setter reads no reactive values
  useEffect(() => {
    setRunStatusText(null);
  }, [activeRunId]);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const openSessionGenRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  // Abort any in-flight run stream on unmount so navigation never leaks
  // fetches or writes state for an unmounted conversation.
  useEffect(() => () => abortRef.current?.abort(), []);

  // Generation guard: switching agents mid-load must not let the previous
  // agent's slower session list overwrite the newly selected agent's.
  const sessionsGenRef = useRef(0);
  const loadSessions = useCallback(() => {
    const gen = ++sessionsGenRef.current;
    setSessionsLoading(true);
    setSessionsLoadFailed(false);
    void api
      .listSessions(agent.slug)
      .then((raw) => {
        if (gen !== sessionsGenRef.current) return;
        setSessionsLoading(false);
        setSessions(
          raw
            .map((s) => ({
              id: String(s.id ?? s.session_id ?? s.sessionKey ?? ""),
              title: String(s.title ?? s.name ?? s.id ?? "Untitled session"),
              pinned: s.pinned === true,
              archived: s.archived === true,
              updatedAt:
                typeof s.updated_at === "string"
                  ? s.updated_at
                  : typeof s.updatedAt === "string"
                    ? s.updatedAt
                    : undefined,
            }))
            .filter((s) => Boolean(s.id)),
        );
      })
      .catch((e) => {
        if (gen !== sessionsGenRef.current) return;
        setSessions([]);
        setSessionsLoading(false);
        setSessionsLoadFailed(true);
        onActionFail("Could not load sessions")(e);
      });
  }, [api, agent.slug, onActionFail]);

  useEffect(() => {
    abortRef.current?.abort();
    // Previous agent's stream state must not bleed into this conversation.
    openSessionGenRef.current++;
    setActiveSessionKey(`h365:web:${agent.slug}`);
    setTurns([]);
    setVisibleTurnCount(50);
    setEvents([]);
    setActiveRunId(null);
    setStreaming(false);
    setConfirmingDeleteSessionId(null);
    setEditingSessionId(null);
    setClarifyQuestion(null);
    setClarifyMeta(null);
    setClarifyAnswer("");
    setSessionCreateNotice(null);
    loadSessions();
    stickToBottomRef.current = true;
    setSkillsLoaded(false);
    setSkillsFailed(false);
    let cancelled = false;
    void api
      .listSkills(agent.slug)
      .then((res) => {
        if (!cancelled) {
          setSkills(res);
          setSkillsLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          // Failure is NOT "loaded with zero skills": keep skillsLoaded false
          // and flag the failure so the slash menu says so instead of both a
          // false empty state and an endless "Loading skills…".
          setSkills([]);
          setSkillsFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [api, agent.slug, loadSessions]);

  // "Active now" strip for the empty hero: fetched on mount/agent change
  // only (no polling). Failure silently leaves the list empty (the hero
  // then renders its honest empty line) and never blocks chat.
  useEffect(() => {
    let cancelled = false;
    setActiveRunsForAgent([]);
    void api
      .listActiveRuns()
      .then((runs) => {
        if (!cancelled) setActiveRunsForAgent(runs.filter((r) => r.profileSlug === agent.slug));
      })
      .catch(() => {
        if (!cancelled) setActiveRunsForAgent([]);
      });
    return () => {
      cancelled = true;
    };
  }, [api, agent.slug]);

  // Sequence guard: rapid session clicks (or an agent switch) must not let a
  // slower earlier transcript overwrite (or wipe) the current one.
  const openSession = async (sessionId: string) => {
    const gen = ++openSessionGenRef.current;
    const slug = agent.slug;
    setActiveSessionKey(sessionId);
    setConfirmingDeleteSessionId(null);
    setSessionCreateNotice(null);
    try {
      const msgs = await api.getSessionMessages(slug, sessionId);
      if (gen !== openSessionGenRef.current) return;
      stickToBottomRef.current = true;
      setTurns(
        msgs
          .filter(
            (m) =>
              (m.role === "user" || m.role === "assistant") &&
              typeof m.content === "string" &&
              m.content.trim().length > 0,
          )
          .map((m, idx) => ({
            id: `hist-${idx}-${Date.now()}`,
            role: m.role === "user" ? "user" : "agent",
            text: m.content,
            timestamp: m.timestamp
              ? new Date(m.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
              : "",
          })),
      );
    } catch {
      if (gen !== openSessionGenRef.current) return;
      setTurns([]);
      setVisibleTurnCount(50);
    }
  };

  const startNewSession = async () => {
    // Generation guard (as in openSession): a slower create must not
    // overwrite a newer select/new/agent-switch that superseded it.
    const gen = ++openSessionGenRef.current;
    const slug = agent.slug;
    let createdId: string | null = null;
    try {
      // Title is optional on the server (CreateSessionBodySchema), so the
      // gateway default applies when it is omitted.
      const created = await api.createSession(slug);
      if (gen !== openSessionGenRef.current) return;
      const createdRecord = created as Record<string, unknown>;
      const nested = createdRecord.session ?? createdRecord.data;
      const raw =
        nested && typeof nested === "object" && !Array.isArray(nested)
          ? (nested as Record<string, unknown>)
          : createdRecord;
      // Same id extraction as loadSessions (id ?? session_id ?? sessionKey),
      // so a created session routes sends exactly like a selected one.
      const id = String(raw.id ?? raw.session_id ?? raw.sessionKey ?? "");
      if (!id) throw new Error("Gateway did not return a session id");
      createdId = id;
      setActiveSessionKey(id);
      setSessionCreateNotice(null);
    } catch {
      if (gen !== openSessionGenRef.current) return;
      // Keep today's local-reset behavior; never block sending.
      setActiveSessionKey(`h365:web:${slug}:${Date.now()}`);
      setSessionCreateNotice(
        "Couldn't create the new session on the gateway. Starting fresh locally. It will save on your first message.",
      );
    }
    setTurns([]);
    setVisibleTurnCount(50);
    setAttachedFiles([]);
    setConfirmingDeleteSessionId(null);
    setEditingSessionId(null);
    if (createdId) loadSessions();
  };

  const handleFilePick = async (files: FileList | null) => {
    if (!files) return;
    const added: Array<{ name: string; content: string }> = [];
    const skipped: string[] = Array.from(files)
      .slice(3)
      .map((f) => f.name);
    for (const f of Array.from(files).slice(0, 3)) {
      if (f.size > 100_000) {
        skipped.push(f.name);
        continue;
      }
      const text = await f.text().catch(() => "");
      if (text) added.push({ name: f.name, content: text });
    }
    if (added.length > 0) setAttachedFiles((prev) => [...prev, ...added]);
    if (skipped.length > 0) {
      setActionError(
        `Not attached: ${skipped.join(", ")}. Only the first 3 files picked are attached, and each must be no larger than 100 KB.`,
      );
    }
  };

  useEffect(() => {
    if (initialPromptDraft) {
      setPrompt(initialPromptDraft);
      setSkillMenuDismissed(false);
      onDraftConsumed?.();
    }
  }, [initialPromptDraft, onDraftConsumed]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: trigger-only dependency, to scroll when turns change; turns is not read in the body
  useEffect(() => {
    if (!stickToBottomRef.current) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    endRef.current?.scrollIntoView?.({ behavior: reduced ? "auto" : "smooth" });
  }, [turns]);

  const visibleTurns = turns.length > visibleTurnCount ? turns.slice(turns.length - visibleTurnCount) : turns;
  const hiddenTurnCount = turns.length - visibleTurns.length;

  // Failed turns keep their prompt in the preceding user turn; strip the
  // "[Attached: …]" suffix handleSend adds so "Send again" retries the text
  // the user actually typed (attachments are not re-sent).
  const retryTextByTurnId = useMemo(() => {
    const map = new Map<string, string>();
    let lastUserText: string | null = null;
    for (const turn of turns) {
      if (turn.role === "user") {
        lastUserText = turn.text.replace(/\n\[Attached:[^\]]*\]$/, "");
      } else if (turn.error && lastUserText) {
        map.set(turn.id, lastUserText);
      }
    }
    return map;
  }, [turns]);

  // Error turns whose retry drops attachments (stripped above) must say so in
  // the UI — "Send again" otherwise implies a faithful re-send.
  const retryDroppedAttachmentsByTurnId = useMemo(() => {
    const dropped = new Set<string>();
    let lastUserHadAttachments = false;
    for (const turn of turns) {
      if (turn.role === "user") {
        lastUserHadAttachments = /\n\[Attached:[^\]]*\]$/.test(turn.text);
      } else if (turn.error && lastUserHadAttachments) {
        dropped.add(turn.id);
      }
    }
    return dropped;
  }, [turns]);

  const showEarlierTurns = () => {
    const el = transcriptScrollRef.current;
    const prevHeight = el?.scrollHeight ?? 0;
    const prevTop = el?.scrollTop ?? 0;
    setVisibleTurnCount((count) => count + 50);
    // Prepended turns push the reading position down; restore it after render.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (el) el.scrollTop = prevTop + (el.scrollHeight - prevHeight);
        // Final expand unmounts the button; move focus to the transcript
        // region instead of dropping it to <body>.
        if (hiddenTurnCount <= 50) el?.focus({ preventScroll: true });
      });
    });
  };

  const slashMatch = useMemo(() => {
    if (skillMenuDismissed || streaming) return null;
    const match = /(?:^|\s)\/([a-zA-Z0-9._-]*)$/.exec(prompt);
    if (!match) return null;
    const term = (match[1] ?? "").toLowerCase();
    const filtered = skills.filter(
      (s) =>
        !term ||
        s.slug.toLowerCase().includes(term) ||
        s.name.toLowerCase().includes(term) ||
        s.description.toLowerCase().includes(term),
    );
    return filtered.slice(0, 8);
  }, [prompt, skills, skillMenuDismissed, streaming]);

  // Active skill index resets in the prompt change handlers (selectSkill + onChange).

  const selectSkill = (skill: SkillDto) => {
    setActiveSkillIndex(0);
    setPrompt((prev) =>
      prev.replace(/(?:^|\s)\/[a-zA-Z0-9._-]*$/, (m) => (m.startsWith(" ") ? ` /${skill.slug} ` : `/${skill.slug} `)),
    );
    setSkillMenuDismissed(true);
  };

  const handleSend = async (overrideText?: string) => {
    setActionError(null);
    const trimmed = (overrideText ?? prompt).trim();
    if (!trimmed || streaming) return;

    const attachmentBlock =
      attachedFiles.length > 0
        ? "\n\n" +
          attachedFiles.map((f) => `--- Attached file: ${f.name} ---\n${f.content.slice(0, 20_000)}`).join("\n\n")
        : "";
    const fullPrompt = `${trimmed}${attachmentBlock}`;

    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const userTurn: ChatTurn = {
      id: `u-${Date.now()}`,
      role: "user",
      text:
        attachedFiles.length > 0 ? `${trimmed}\n[Attached: ${attachedFiles.map((f) => f.name).join(", ")}]` : trimmed,
      timestamp: now,
    };
    const agentTurnId = `a-${Date.now()}`;
    stickToBottomRef.current = true;
    setTurns((prev) => [
      ...prev,
      userTurn,
      { id: agentTurnId, role: "agent", text: "", timestamp: now, streaming: true },
    ]);
    setPrompt("");
    setAttachedFiles([]);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const run = await api.createRun({
        profileSlug: agent.slug,
        prompt: fullPrompt,
        sessionKey: activeSessionKey,
      });
      setActiveRunId(run.runId);
      // First message submitted: a locally started session now saves.
      setSessionCreateNotice(null);

      setTurns((prev) => prev.map((t) => (t.id === agentTurnId ? { ...t, runId: run.runId } : t)));

      for await (const evt of api.streamRunEvents(agent.slug, run.runId, controller.signal)) {
        // Superseded by a newer send on another agent: stop consuming so the
        // stale stream can't write into the successor's conversation.
        if (abortRef.current !== controller) break;
        setEvents((prev) => [evt, ...prev].slice(0, 100));

        if (evt.type === "delta") {
          setTurns((prev) => prev.map((t) => (t.id === agentTurnId ? { ...t, text: t.text + evt.text } : t)));
        } else if (evt.type === "approval_required") {
          onApprovalsUpdated();
        } else if (evt.type === "replay_truncated") {
          setSessionCreateNotice(
            "Some earlier run events were truncated by the gateway replay buffer; the final outcome below is authoritative.",
          );
        } else if (evt.type === "clarify_required") {
          setClarifyQuestion(evt.question);
          setClarifyMeta({
            requestId: evt.requestId,
            executionGeneration: evt.executionGeneration,
            choices: evt.choices,
            multiSelect: evt.multiSelect,
          });
        } else if (evt.type === "completed") {
          setClarifyQuestion(null);
          setClarifyMeta(null);
          setTurns((prev) =>
            prev.map((t) => (t.id === agentTurnId ? { ...t, text: evt.outputText || t.text, streaming: false } : t)),
          );
        } else if (evt.type === "failed") {
          setClarifyQuestion(null);
          setClarifyMeta(null);
          setTurns((prev) =>
            prev.map((t) => (t.id === agentTurnId ? { ...t, error: evt.error, streaming: false } : t)),
          );
        } else if (evt.type === "stream_expired") {
          // Server-side stream lifetime bound (audit REL-1): the run
          // continues upstream; say so instead of freezing on partial text.
          setTurns((prev) =>
            prev.map((t) =>
              t.id === agentTurnId
                ? {
                    ...t,
                    error: evt.error || "Live stream ended (time limit). The run continues in Hermes.",
                    streaming: false,
                  }
                : t,
            ),
          );
        }
      }

      setTurns((prev) => prev.map((t) => (t.id === agentTurnId ? { ...t, streaming: false } : t)));
    } catch (err) {
      setTurns((prev) =>
        prev.map((t) =>
          t.id === agentTurnId
            ? {
                ...t,
                streaming: false,
                error: err instanceof Error ? err.message : "Failed to reach Hermes gateway",
              }
            : t,
        ),
      );
    } finally {
      // Only the current run may clear the shared streaming state; a
      // superseded run's finally must not clobber its successor's.
      if (abortRef.current === controller) {
        setStreaming(false);
        setActiveRunId(null);
        abortRef.current = null;
        // Stream end can drop focus to <body> when the focused control
        // unmounts; land back on the composer when focus was lost.
        if (document.activeElement === document.body) {
          requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
        }
      }
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    if (activeRunId) {
      void api.stopRun(activeRunId, agent.slug).catch(onActionFail("Could not stop the run"));
    }
  };

  const handleSteer = async () => {
    if (!activeRunId || !steerText.trim()) return;
    const msg = steerText.trim();
    setSteerText("");
    await api.steerRun(activeRunId, agent.slug, msg).catch((e) => {
      setSteerText(msg);
      onActionFail("Could not steer the run")(e);
    });
  };

  const starterPrompts = useMemo(() => {
    const firstSkill = skills[0];
    return [
      agent.isChiefOfStaff
        ? "Summarize current priorities and active projects"
        : `What can you help me with as ${agent.displayName}?`,
      firstSkill ? `/${firstSkill.slug} ` : "Propose a structured plan for a new project",
      "Check what tools and context you have access to",
    ];
  }, [agent, skills]);

  return (
    <div className={styles.shell}>
      {sessionsOpen && (
        <aside id="conv-sessions-pane" className={styles.sessionsPane} aria-label="Session history">
          <div className={styles.sessionsHeader}>
            <div className={styles.headerTextWrap}>
              <Caption1 className={styles.eyebrow}>History</Caption1>
              <Text weight="semibold" size={300}>
                Sessions
              </Text>
              {sessions.length > 0 && (
                <Caption1 className={`${styles.subtle} ${styles.tabular}`}>{sessions.length} saved</Caption1>
              )}
              {profileTokenRollup && (
                <Caption1 className={`${styles.subtle} ${styles.tabular}`}>
                  {profileTokenRollup.total.toLocaleString()} tokens · {profileTokenRollup.runs} run(s)
                  {profileTokenRollup.capped ? " (latest 500 runs)" : ""} · ledger
                </Caption1>
              )}
            </div>
            <div style={{ display: "flex", gap: "4px", alignItems: "center" }}>
              <Button
                size="small"
                appearance="subtle"
                className={styles.target44}
                icon={<AddRegular />}
                aria-label="New session"
                onClick={() => void startNewSession()}
              >
                New
              </Button>
              <Button
                size="small"
                appearance="transparent"
                className={styles.target44}
                style={{ minWidth: "44px" }}
                icon={<DismissRegular />}
                aria-label="Close sessions"
                onClick={() => setSessionsOpen(false)}
              />
            </div>
          </div>
          <div className={styles.filterWrap}>
            <input
              type="text"
              className={styles.textInput}
              placeholder="Filter sessions…"
              aria-label="Filter sessions"
              value={sessionFilter}
              onChange={(e) => setSessionFilter(e.target.value)}
            />
          </div>
          <div style={{ display: "flex", gap: "6px", padding: "0 12px 8px" }}>
            <Button
              size="small"
              appearance="subtle"
              className={styles.target44}
              onClick={() =>
                void api
                  .sessionsStats(agent.slug)
                  .then((r) => setSessionCreateNotice(r.stdout.slice(0, 400)))
                  .catch(onActionFail("Could not load session statistics"))
              }
            >
              Store stats
            </Button>
            <Button
              size="small"
              appearance="subtle"
              className={styles.target44}
              onClick={() =>
                void api
                  .exportSessionsText(agent.slug)
                  .then(({ text, truncated }) => {
                    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `sessions-${agent.slug}.jsonl`;
                    a.click();
                    URL.revokeObjectURL(url);
                    if (truncated)
                      setSessionCreateNotice("Export truncated at the size cap — narrow it by exporting one session.");
                  })
                  .catch(onActionFail("Could not export sessions"))
              }
            >
              Export sessions
            </Button>
          </div>
          <div className={styles.sessionsList}>
            {sessions
              .filter((s) => !sessionFilter.trim() || s.title.toLowerCase().includes(sessionFilter.toLowerCase()))
              .map((s) => (
                <div key={s.id} className={styles.sessionItem}>
                  <div
                    className={mergeClasses(styles.sessionRow, activeSessionKey === s.id && styles.sessionRowActive)}
                  >
                    {editingSessionId === s.id ? (
                      <>
                        <input
                          type="text"
                          className={styles.renameInput}
                          aria-label="Session title"
                          ref={renameInputRef}
                          value={editSessionTitle}
                          onChange={(e) => setEditSessionTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && editSessionTitle.trim()) {
                              void api
                                .updateSession(agent.slug, s.id, { title: editSessionTitle.trim() })
                                .then(() => {
                                  setEditingSessionId(null);
                                  loadSessions();
                                })
                                .catch(onActionFail("Could not rename the session"));
                            } else if (e.key === "Escape") {
                              setEditingSessionId(null);
                            }
                          }}
                        />
                        <Button
                          size="small"
                          appearance="transparent"
                          className={styles.sessionAction}
                          icon={<CheckmarkRegular />}
                          aria-label={`Save session name for ${s.title}`}
                          disabled={!editSessionTitle.trim()}
                          onClick={() =>
                            void api
                              .updateSession(agent.slug, s.id, { title: editSessionTitle.trim() })
                              .then(() => {
                                setEditingSessionId(null);
                                loadSessions();
                              })
                              .catch(onActionFail("Could not rename the session"))
                          }
                        />
                        <Button
                          size="small"
                          appearance="transparent"
                          className={styles.sessionAction}
                          icon={<DismissRegular />}
                          aria-label="Cancel rename"
                          onClick={() => setEditingSessionId(null)}
                        />
                      </>
                    ) : confirmingDeleteSessionId === s.id ? (
                      <>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <Text size={200} weight="semibold" style={{ display: "block" }}>
                            {s.title}
                          </Text>
                          <Caption1 className={styles.dangerText} role="status" style={{ display: "block" }}>
                            “{s.title}” will be deleted permanently and cannot be undone.
                          </Caption1>
                        </div>
                        <Button
                          size="small"
                          appearance="primary"
                          className={styles.sessionAction}
                          aria-label={`Confirm delete session ${s.title}`}
                          onClick={() => {
                            setConfirmingDeleteSessionId(null);
                            void api
                              .deleteSession(agent.slug, s.id)
                              .then(loadSessions)
                              .catch(onActionFail("Could not delete the session"));
                          }}
                        >
                          Confirm
                        </Button>
                        <Button
                          size="small"
                          appearance="subtle"
                          className={styles.sessionAction}
                          onClick={() => setConfirmingDeleteSessionId(null)}
                        >
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className={styles.sessionTitleButton}
                          aria-current={activeSessionKey === s.id ? true : undefined}
                          onClick={() => void openSession(s.id)}
                        >
                          <span className={styles.sessionTitleText} title={s.title}>
                            {s.title}
                          </span>
                          {s.updatedAt && !Number.isNaN(Date.parse(s.updatedAt)) && (
                            <span className={styles.sessionMeta}>
                              {new Date(s.updatedAt).toLocaleDateString([], {
                                month: "short",
                                day: "numeric",
                                year: "numeric",
                              })}
                            </span>
                          )}
                        </button>
                        <Button
                          size="small"
                          appearance="transparent"
                          className={styles.sessionAction}
                          icon={<EditRegular />}
                          aria-label={`Rename ${s.title}`}
                          onClick={() => {
                            setEditingSessionId(s.id);
                            setEditSessionTitle(s.title);
                          }}
                        />
                        <Button
                          size="small"
                          appearance="transparent"
                          className={styles.sessionAction}
                          icon={<LockClosedRegular />}
                          aria-label={`Lock model for ${s.title}`}
                          title={
                            agent.model
                              ? `Lock this session to ${agent.model}`
                              : "No model configured for this profile to lock to"
                          }
                          disabled={!agent.model}
                          onClick={() =>
                            agent.model &&
                            void api
                              .lockSessionModel(agent.slug, s.id, agent.model)
                              .then(loadSessions)
                              .catch(onActionFail("Could not lock the session model"))
                          }
                        />
                        <Button
                          size="small"
                          appearance={s.pinned ? "primary" : "transparent"}
                          className={styles.sessionAction}
                          icon={<PinRegular />}
                          aria-label={`${s.pinned ? "Unpin" : "Pin"} ${s.title}`}
                          title={s.pinned ? "Unpin session" : "Pin session"}
                          onClick={() =>
                            void api
                              .updateSession(agent.slug, s.id, { pinned: !s.pinned })
                              .then(loadSessions)
                              .catch(onActionFail("Could not update the session pin"))
                          }
                        />
                      </>
                    )}
                    {confirmingDeleteSessionId !== s.id && (
                      <>
                        <Button
                          size="small"
                          appearance="transparent"
                          className={styles.sessionAction}
                          icon={<BranchForkRegular />}
                          aria-label={`Fork ${s.title}`}
                          onClick={() =>
                            void api
                              .forkSession(agent.slug, s.id)
                              .then(loadSessions)
                              .catch(onActionFail("Could not fork the session"))
                          }
                        />
                        <Button
                          size="small"
                          appearance="transparent"
                          className={styles.sessionAction}
                          icon={<DeleteRegular />}
                          aria-label={`Delete ${s.title}`}
                          onClick={() => {
                            setEditingSessionId(null);
                            setConfirmingDeleteSessionId(s.id);
                          }}
                        />
                      </>
                    )}
                  </div>
                </div>
              ))}
            {sessionsLoading && sessions.length === 0 && (
              <Caption1 className={styles.subtle} role="status" style={{ padding: "8px" }}>
                Loading sessions…
              </Caption1>
            )}
            {sessions.length === 0 && !sessionsLoading && sessionsLoadFailed && (
              <div className={styles.sessionsEmpty}>
                <Text size={200} weight="semibold">
                  Couldn’t load sessions
                </Text>
                <Caption1 className={styles.subtle}>
                  Your saved sessions may still exist — this list just didn’t load. You can keep chatting below, or try
                  again.
                </Caption1>
                <Button
                  size="small"
                  appearance="subtle"
                  className={styles.target44}
                  style={{ alignSelf: "flex-start" }}
                  onClick={loadSessions}
                >
                  Try again
                </Button>
              </div>
            )}
            {sessions.length === 0 && !sessionsLoading && !sessionsLoadFailed && (
              <div className={styles.sessionsEmpty}>
                <Text size={200} weight="semibold">
                  No saved sessions yet
                </Text>
                <Caption1 className={styles.subtle}>
                  This conversation will appear here after the first exchange. Send a message below, or choose New to
                  start again.
                </Caption1>
              </div>
            )}
            {sessions.length > 0 &&
              sessionFilter.trim() &&
              sessions.filter((s) => s.title.toLowerCase().includes(sessionFilter.trim().toLowerCase())).length ===
                0 && (
                <div style={{ padding: "8px" }}>
                  <Caption1 className={styles.subtle} role="status" style={{ display: "block" }}>
                    No session titles match “{sessionFilter.trim()}”.
                  </Caption1>
                  <Button
                    size="small"
                    appearance="subtle"
                    className={styles.target44}
                    style={{ marginTop: "4px" }}
                    onClick={() => setSessionFilter("")}
                  >
                    Clear filter
                  </Button>
                </div>
              )}
            {sessionFilter.trim() && (
              <div style={{ padding: "4px 8px 8px" }}>
                <Caption1 className={styles.subtle} role="status">
                  {searchingContent
                    ? "Searching message content across all sessions…"
                    : contentHits.length > 0
                      ? `Message matches (${contentHits.length}):`
                      : contentSearchFailures > 0
                        ? `No message-content matches in the ${Math.max(contentScanned - contentSearchFailures, 0)} sessions that loaded (${contentSearchFailures} couldn't be loaded).`
                        : contentTruncated
                          ? `No message-content matches in the first ${contentScanned} sessions (your history has more).`
                          : "No message-content matches."}
                </Caption1>
                {contentHits.map((hit) => {
                  const title = sessions.find((s) => s.id === hit.sessionId)?.title ?? hit.sessionId;
                  return (
                    <button
                      key={hit.sessionId}
                      type="button"
                      className={styles.contentHitButton}
                      onClick={() => void openSession(hit.sessionId)}
                    >
                      <Text size={200} weight="semibold">
                        {title}
                      </Text>
                      <span className={styles.contentSnippet}>…{hit.snippet}…</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      )}

      <div className={styles.main}>
        <div className={styles.header}>
          <div className={styles.headerGroup}>
            <Button
              appearance={sessionsOpen ? "subtle" : "transparent"}
              aria-pressed={sessionsOpen}
              aria-controls={sessionsOpen ? "conv-sessions-pane" : undefined}
              className={styles.target44}
              size="small"
              icon={<HistoryRegular />}
              onClick={() => {
                setSessionsOpen((v) => !v);
                loadSessions();
              }}
            >
              Sessions
              {sessions.length > 0 && (
                <Badge appearance="tint" size="small" className={styles.countBadge}>
                  {sessions.length}
                </Badge>
              )}
            </Button>
            <AgentIdentityChip agent={agent} />
          </div>
          <div className={styles.headerActions}>
            <Button
              appearance="subtle"
              size="small"
              className={styles.target44}
              icon={<SettingsRegular />}
              aria-label={`Change model for ${agent.displayName}, current: ${agent.model ?? "none selected"}`}
              onClick={() => onChangeModel(agent)}
            >
              {agent.model ?? "Select model"}
            </Button>
            <Button
              appearance={inspectorOpen ? "subtle" : "transparent"}
              aria-pressed={inspectorOpen}
              aria-controls={inspectorOpen ? "conv-inspector" : undefined}
              aria-label={events.length > 0 ? `Inspector, ${events.length} events` : "Inspector"}
              className={styles.target44}
              size="small"
              icon={<PanelRightRegular />}
              onClick={() => setInspectorOpen((v) => !v)}
            >
              Inspector
              {events.length > 0 && (
                <Badge aria-hidden="true" appearance="tint" size="small" className={styles.countBadge}>
                  {events.length}
                </Badge>
              )}
            </Button>
          </div>
        </div>

        {/* B10: one stable h1 for this view, never swapped by transcript state.
            The visible name in the empty state below is plain text, not a heading. */}
        <h1 className={styles.srOnly}>{agent.displayName} conversation</h1>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable transcript region must be keyboard-focusable to scroll earlier turns */}
        <div ref={transcriptScrollRef} tabIndex={0} className={styles.transcriptScroll} {...transcriptRegionProps}>
          <div className={styles.transcriptInner}>
            {turns.length === 0 ? (
              <>
                <div className={styles.emptyHero}>
                  <Caption1 className={styles.eyebrow}>Conversation</Caption1>
                  <Subtitle2 as="p" className={styles.agentNameDisplay}>
                    {agent.displayName}
                  </Subtitle2>
                  <Body1 className={styles.subtle}>
                    {agent.description ||
                      "Runs locally on your Hermes Agent runtime. Type / to invoke installed skills."}
                  </Body1>
                  <Caption1 className={styles.subtle}>
                    Tool calls and approvals appear in the Inspector while a run is active.
                  </Caption1>
                  <div className={styles.starterGrid}>
                    {starterPrompts.map((s) => (
                      <Button
                        key={s}
                        size="small"
                        appearance="outline"
                        icon={<SendRegular />}
                        className={styles.starterButton}
                        onClick={() => {
                          if (s.startsWith("/")) {
                            setPrompt(s);
                            composerRef.current?.focus({ preventScroll: true });
                          } else {
                            void handleSend(s);
                          }
                        }}
                      >
                        {s.startsWith("/") ? `Use the ${s.trim().replace(/^\//, "").trim()} skill` : s.trim()}
                      </Button>
                    ))}
                  </div>
                  {sessions.length > 0 && (
                    <div style={{ width: "100%", marginTop: "8px" }}>
                      <Caption1 className={styles.eyebrow}>Recent conversations</Caption1>
                      <div className={styles.starterGrid} style={{ marginTop: "8px" }}>
                        {sessions.slice(0, 3).map((s) => (
                          <Button
                            key={s.id}
                            size="small"
                            appearance="subtle"
                            className={styles.starterButton}
                            onClick={() => void openSession(s.id)}
                          >
                            <span
                              style={{ display: "flex", justifyContent: "space-between", width: "100%", gap: "12px" }}
                            >
                              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {s.title}
                              </span>
                              {s.updatedAt && (
                                <Caption1 className={`${styles.subtle} ${styles.tabular}`}>
                                  {new Date(s.updatedAt).toLocaleDateString()}
                                </Caption1>
                              )}
                            </span>
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                <div
                  style={{
                    marginTop: "auto",
                    width: "100%",
                    maxWidth: "620px",
                    marginLeft: "auto",
                    marginRight: "auto",
                    boxSizing: "border-box",
                    padding: "0 16px 32px",
                  }}
                >
                  <Caption1 className={styles.eyebrow}>Active now</Caption1>
                  {activeRunsForAgent.length > 0 ? (
                    <div className={styles.starterGrid} style={{ marginTop: "8px" }}>
                      {activeRunsForAgent.slice(0, 3).map((run) => (
                        <Button
                          key={run.runId}
                          size="small"
                          appearance="subtle"
                          className={styles.starterButton}
                          onClick={() => setInspectorOpen(true)}
                        >
                          <span className={styles.tabular}>
                            {run.runId.slice(0, 8)} · {run.status} · started{" "}
                            {Number.isNaN(Date.parse(run.startedAt))
                              ? run.startedAt
                              : new Date(run.startedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          </span>
                        </Button>
                      ))}
                    </div>
                  ) : (
                    <div style={{ marginTop: "8px" }}>
                      <Caption1 className={styles.subtle}>
                        Nothing running right now — runs you start will appear here.
                      </Caption1>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <>
                {hiddenTurnCount > 0 && (
                  <Button
                    appearance="outline"
                    size="small"
                    className={styles.target44}
                    aria-label={`Show ${hiddenTurnCount} earlier turns`}
                    onClick={showEarlierTurns}
                  >
                    Show earlier turns ({hiddenTurnCount} hidden)
                  </Button>
                )}
                {visibleTurns.map((turn) =>
                  turn.role === "user" ? (
                    <div key={turn.id} className={mergeClasses(styles.userTurnWrap, styles.turnEnter)}>
                      <div className={styles.userTurn}>{turn.text}</div>
                      {turn.timestamp && (
                        <Caption1 className={`${styles.subtle} ${styles.tabular}`}>{turn.timestamp}</Caption1>
                      )}
                    </div>
                  ) : (
                    <article key={turn.id} className={mergeClasses(styles.agentTurn, styles.turnEnter)}>
                      <div className={styles.agentTurnHeader}>
                        <Avatar
                          name={agent.displayName}
                          size={28}
                          color={agent.isChiefOfStaff ? "brand" : "colorful"}
                        />
                        <Text weight="semibold" size={300}>
                          {agent.displayName}
                        </Text>
                        <Caption1 className={`${styles.subtle} ${styles.tabular}`}>{turn.timestamp}</Caption1>
                      </div>
                      <div className={styles.agentTurnBody}>
                        {turn.error ? (
                          <div className={styles.errorBox} role="alert">
                            <Text size={200} weight="semibold" style={{ color: tokens.colorPaletteRedForeground1 }}>
                              This run didn’t finish
                            </Text>
                            <Text size={300} style={{ color: tokens.colorPaletteRedForeground1 }}>
                              {turn.error}
                            </Text>
                            <Caption1 style={{ color: tokens.colorPaletteRedForeground1 }}>
                              Nothing was sent further. Check the Inspector for the events leading up to this, then send
                              your message again.
                            </Caption1>
                            {retryTextByTurnId.get(turn.id) && (
                              <Button
                                size="small"
                                appearance="secondary"
                                className={styles.target44}
                                style={{ alignSelf: "flex-start", marginTop: "4px" }}
                                disabled={streaming}
                                onClick={() => {
                                  const retryText = retryTextByTurnId.get(turn.id);
                                  if (retryText) void handleSend(retryText);
                                }}
                              >
                                Send again
                              </Button>
                            )}
                            {retryDroppedAttachmentsByTurnId.has(turn.id) && (
                              <Caption1 style={{ color: tokens.colorPaletteRedForeground1 }}>
                                Attachments from the original message won’t be re-sent — attach them again if you still
                                need them.
                              </Caption1>
                            )}
                          </div>
                        ) : turn.text ? (
                          <MarkdownContent text={turn.text} />
                        ) : null}
                        {/* Reserved-height slot: streaming status never shifts
                          the transcript when it appears or clears. */}
                        <div className={styles.streamSlot}>
                          {turn.streaming && (
                            <>
                              <Spinner size="tiny" />
                              <Caption1 className={styles.subtle}>
                                {turn.text ? "Streaming…" : "Working locally in Hermes…"}
                              </Caption1>
                            </>
                          )}
                        </div>
                      </div>
                    </article>
                  ),
                )}
              </>
            )}
            <div ref={endRef} />
          </div>
        </div>

        <div className={styles.composerArea}>
          {clarifyQuestion && activeRunId && (
            <div className={styles.clarifyBar}>
              <div className={styles.clarifyTextWrap}>
                <Caption1 className={styles.eyebrow}>Agent question</Caption1>
                <Text size={300} weight="semibold" role="status">
                  {clarifyQuestion}
                </Text>
                {clarifyMeta?.choices && clarifyMeta.choices.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "6px" }}>
                    {clarifyMeta.choices.map((choice) => (
                      <Button
                        key={choice}
                        size="small"
                        className={styles.target44}
                        appearance={
                          (
                            clarifyMeta.multiSelect
                              ? clarifyAnswer
                                  .split(",")
                                  .map((c) => c.trim())
                                  .includes(choice)
                              : clarifyAnswer.trim() === choice
                          )
                            ? "primary"
                            : "secondary"
                        }
                        aria-pressed={
                          clarifyMeta.multiSelect
                            ? clarifyAnswer
                                .split(",")
                                .map((c) => c.trim())
                                .includes(choice)
                            : clarifyAnswer.trim() === choice
                        }
                        onClick={() => {
                          if (clarifyMeta.multiSelect) {
                            const picked = clarifyAnswer
                              .split(",")
                              .map((c) => c.trim())
                              .filter(Boolean);
                            const next = picked.includes(choice)
                              ? picked.filter((c) => c !== choice)
                              : [...picked, choice];
                            setClarifyAnswer(next.join(", "));
                          } else {
                            setClarifyAnswer(choice);
                          }
                        }}
                      >
                        {choice}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
              <Textarea
                style={{ flex: "1 1 220px", minWidth: 0 }}
                aria-label="Reply to agent clarification"
                placeholder="Reply to agent…"
                value={clarifyAnswer}
                onChange={(_ev, d) => setClarifyAnswer(d.value)}
              />
              <Button
                appearance="primary"
                size="small"
                className={styles.target44}
                disabled={!clarifyAnswer.trim()}
                onClick={() => {
                  const ans = clarifyAnswer.trim();
                  const meta = clarifyMeta;
                  const question = clarifyQuestion;
                  setClarifyAnswer("");
                  setClarifyQuestion(null);
                  setClarifyMeta(null);
                  void api
                    .clarifyRun(activeRunId, agent.slug, ans, {
                      requestId: meta?.requestId,
                      executionGeneration: meta?.executionGeneration,
                    })
                    .catch((e) => {
                      setClarifyAnswer(ans);
                      setClarifyQuestion(question);
                      setClarifyMeta(meta);
                      onActionFail("Could not deliver the clarification")(e);
                    });
                }}
              >
                Answer
              </Button>
            </div>
          )}

          <div className={styles.composerInner}>
            {actionError && (
              <div className={styles.errorBanner} role="alert">
                <Text size={200} style={{ color: tokens.colorPaletteRedForeground1, flex: 1 }}>
                  {actionError}
                </Text>
                <Button
                  size="small"
                  appearance="transparent"
                  className={styles.target44}
                  icon={<DismissRegular />}
                  aria-label="Dismiss error"
                  onClick={() => setActionError(null)}
                />
              </div>
            )}
            {sessionCreateNotice && (
              <Caption1 className={`${styles.subtle} ${styles.sessionNotice}`} role="status">
                {sessionCreateNotice}
              </Caption1>
            )}
            {slashMatch && slashMatch.length > 0 && (
              <div className={styles.skillMenu} role="listbox" id="conv-skill-listbox" aria-label="Hermes skills">
                <div style={{ padding: "2px 8px 4px", display: "flex", justifyContent: "space-between" }}>
                  <Caption1 className={styles.subtle}>Hermes skills (Enter to insert)</Caption1>
                  <Caption1 className={`${styles.subtle} ${styles.tabular}`}>{slashMatch.length} shown</Caption1>
                </div>
                {slashMatch.map((skill, idx) => (
                  <button
                    key={`${skill.scope}-${skill.slug}`}
                    id={`conv-skill-${skill.slug}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={idx === activeSkillIndex}
                    className={mergeClasses(styles.skillOption, idx === activeSkillIndex && styles.skillOptionActive)}
                    onMouseEnter={() => setActiveSkillIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectSkill(skill);
                    }}
                  >
                    <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                      <Text weight="semibold" size={200}>
                        /{skill.slug}
                      </Text>
                      <Caption1 className={styles.subtle} truncate wrap={false}>
                        {skill.description || skill.name}
                      </Caption1>
                    </div>
                    <Badge appearance="tint" size="small">
                      {skill.scope}
                    </Badge>
                  </button>
                ))}
              </div>
            )}

            {slashMatch && slashMatch.length === 0 && (
              <div className={styles.skillMenu} role="status">
                <Caption1 className={styles.subtle} style={{ padding: "4px 8px" }}>
                  {skillsFailed
                    ? "Skills couldn't be loaded. Press Escape, then type / to try again."
                    : skillsLoaded
                      ? "No skills match. Keep typing to narrow the list, or press Escape to dismiss."
                      : "Loading skills…"}
                </Caption1>
              </div>
            )}

            <div className={styles.composerCard}>
              {streaming && activeRunId ? (
                <>
                  <textarea
                    className={styles.composerInput}
                    placeholder="Steer active run mid-execution…"
                    aria-label="Steer active run"
                    value={steerText}
                    onChange={(e) => setSteerText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleSteer();
                      }
                    }}
                  />
                  <div className={styles.composerFooter}>
                    <Caption1 role="status" className={`${styles.subtle} ${styles.tabular}`}>
                      {agent.displayName} is working…{events.length > 0 ? ` · ${events.length} events` : ""}
                    </Caption1>
                    <div style={{ display: "flex", gap: "8px" }}>
                      <Button
                        size="small"
                        appearance="secondary"
                        className={styles.target44}
                        disabled={!steerText.trim()}
                        onClick={() => void handleSteer()}
                      >
                        Steer
                      </Button>
                      <Button
                        size="small"
                        appearance="secondary"
                        className={styles.target44}
                        icon={<StopRegular />}
                        onClick={handleStop}
                      >
                        Stop
                      </Button>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  {/* biome-ignore lint/a11y/useFocusableInteractive: APG editable-combobox pattern, where keyboard focus lives on the inner textarea textbox, not the wrapper */}
                  <div
                    role="combobox"
                    aria-label={`Message ${agent.displayName}`}
                    aria-expanded={Boolean(slashMatch && slashMatch.length > 0)}
                    aria-haspopup="listbox"
                    aria-controls="conv-skill-listbox"
                  >
                    <textarea
                      ref={composerRef}
                      className={styles.composerInput}
                      placeholder={`Message ${agent.displayName}…`}
                      aria-label={`Message ${agent.displayName}`}
                      aria-autocomplete="list"
                      aria-activedescendant={
                        slashMatch?.[activeSkillIndex] ? `conv-skill-${slashMatch[activeSkillIndex]?.slug}` : undefined
                      }
                      value={prompt}
                      onChange={(e) => {
                        setPrompt(e.target.value);
                        setActiveSkillIndex(0);
                        setSkillMenuDismissed(false);
                        if (e.target.value.includes("/") && skills.length === 0) {
                          void api
                            .listSkills(agent.slug)
                            .then((res) => {
                              setSkills(res);
                              setSkillsLoaded(true);
                              setSkillsFailed(false);
                            })
                            .catch(() => setSkillsFailed(true));
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Escape" && slashMatch && slashMatch.length === 0) {
                          e.preventDefault();
                          setSkillMenuDismissed(true);
                          return;
                        }
                        if (slashMatch && slashMatch.length > 0) {
                          if (e.key === "ArrowDown") {
                            e.preventDefault();
                            setActiveSkillIndex((i) => (i + 1) % slashMatch.length);
                            return;
                          }
                          if (e.key === "ArrowUp") {
                            e.preventDefault();
                            setActiveSkillIndex((i) => (i - 1 + slashMatch.length) % slashMatch.length);
                            return;
                          }
                          // B7: Tab keeps its native focus movement. Only
                          // Arrows+Enter+Esc drive the skill menu.
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            const chosen = slashMatch[activeSkillIndex] ?? slashMatch[0];
                            if (chosen) selectSkill(chosen);
                            return;
                          }
                          if (e.key === "Escape") {
                            e.preventDefault();
                            setSkillMenuDismissed(true);
                            return;
                          }
                        }
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          void handleSend();
                        }
                      }}
                    />
                  </div>
                  <div className={styles.composerFooter}>
                    <div style={{ display: "flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
                      <Button
                        size="small"
                        appearance="subtle"
                        className={styles.target44}
                        icon={<AppsRegular />}
                        onClick={() => {
                          setPrompt((prev) =>
                            /(?:^|\s)\/[\w.-]*$/.test(prev)
                              ? prev
                              : `${prev}${prev === "" || prev.endsWith(" ") ? "/" : " /"}`,
                          );
                          setSkillMenuDismissed(false);
                          composerRef.current?.focus({ preventScroll: true });
                        }}
                      >
                        Skills ({skills.length})
                      </Button>
                      <Button
                        size="small"
                        appearance="subtle"
                        className={styles.target44}
                        icon={<AttachRegular />}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        Attach
                      </Button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        aria-label="Attach files"
                        multiple
                        accept=".md,.txt,.json,.yaml,.yml,.csv,.ts,.js,.py,.html,.css"
                        style={{ display: "none" }}
                        onChange={(e) => void handleFilePick(e.target.files)}
                      />
                      {attachedFiles.map((f, idx) => (
                        <span
                          key={`${f.name}-${f.content.length}`}
                          style={{ display: "inline-flex", alignItems: "center", gap: "2px" }}
                        >
                          <Badge appearance="tint" size="small">
                            {f.name}
                          </Badge>
                          <Button
                            size="small"
                            appearance="transparent"
                            className={styles.target44}
                            style={{ minWidth: "44px" }}
                            icon={<DismissRegular />}
                            aria-label={`Remove attachment ${f.name}`}
                            onClick={() => setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))}
                          />
                        </span>
                      ))}
                    </div>
                    <Button
                      size="small"
                      appearance="primary"
                      className={styles.target44}
                      style={{ marginLeft: "auto" }}
                      icon={<SendRegular />}
                      disabled={!prompt.trim()}
                      onClick={() => void handleSend()}
                    >
                      Send
                    </Button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {inspectorOpen && (
        <aside id="conv-inspector" className={styles.inspector} aria-label="Execution Inspector">
          <div className={styles.inspectorHeader}>
            <div className={styles.headerTextWrap}>
              <Caption1 className={styles.eyebrow}>{agent.displayName}</Caption1>
              <Text weight="semibold" size={300}>
                Execution <span className={styles.serifAccent}>Inspector</span>
              </Text>
              {events.length > 0 && (
                <Caption1 className={`${styles.subtle} ${styles.tabular}`}>{events.length} events</Caption1>
              )}
              {runStatusText && (
                <Caption1 role="status" className={`${styles.subtle} ${styles.tabular}`}>
                  {runStatusText}
                </Caption1>
              )}
            </div>
            <Button
              appearance="subtle"
              size="small"
              className={styles.target44}
              icon={<ArrowClockwiseRegular />}
              aria-label="Refresh run status"
              disabled={!activeRunId || runStatusBusy}
              onClick={() => {
                if (!activeRunId) return;
                setRunStatusBusy(true);
                void api
                  .getRun(activeRunId, agent.slug)
                  .then((run) => {
                    const raw = run.status ?? run.state ?? run.run_status;
                    setRunStatusText(
                      typeof raw === "string" && raw
                        ? `Run status: ${raw}`
                        : "Run fetched, but the gateway returned no status field.",
                    );
                  })
                  .catch(() => setRunStatusText("Couldn't fetch the latest run status."))
                  .finally(() => setRunStatusBusy(false));
              }}
            />
            <Button
              appearance="subtle"
              size="small"
              className={styles.target44}
              icon={<DismissRegular />}
              aria-label="Close execution inspector"
              onClick={() => setInspectorOpen(false)}
            />
          </div>
          <div className={styles.inspectorBody}>
            {events.length === 0 ? (
              <div className={styles.inspectorEmpty}>
                <Text size={200} weight="semibold">
                  No events yet
                </Text>
                <Caption1 className={styles.subtle}>
                  Tool calls, approvals, and stream events appear here while a run is active. Open this panel during a
                  run to watch them arrive.
                </Caption1>
              </div>
            ) : (
              events.map((evt, idx) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: append-only execution stream; position is the only stable identity for repeated delta events
                <div key={`${evt.runId}-${idx}`} className={styles.eventRow}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "4px" }}>
                    <Badge appearance="tint" size="small">
                      {evt.type}
                    </Badge>
                    <Caption1 className={`${styles.subtle} ${styles.tabular}`}>
                      {new Date(evt.timestamp).toLocaleTimeString()}
                    </Caption1>
                  </div>
                  <div>
                    {"toolName" in evt
                      ? `${evt.toolName}${"ok" in evt && !evt.ok ? " failed" : ""}${evt.summary ? `: ${evt.summary}` : ""}`
                      : "summary" in evt
                        ? evt.summary
                        : "text" in evt
                          ? evt.text.slice(0, 160)
                          : "error" in evt
                            ? evt.error
                            : evt.runId}
                  </div>
                  {"usage" in evt && evt.usage && (
                    <Caption1 className={`${styles.subtle} ${styles.tabular}`}>
                      {[
                        ["input", evt.usage.inputTokens],
                        ["output", evt.usage.outputTokens],
                        ["total", evt.usage.totalTokens],
                        ["cache-read", evt.usage.cacheReadTokens],
                        ["cache-write", evt.usage.cacheWriteTokens],
                        ["reasoning", evt.usage.reasoningTokens],
                      ]
                        .filter(([, v]) => typeof v === "number")
                        .map(([label, v]) => `${(v as number).toLocaleString()} ${label}`)
                        .join(" · ")}{" "}
                      tokens
                    </Caption1>
                  )}
                </div>
              ))
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
