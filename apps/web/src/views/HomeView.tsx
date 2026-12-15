import { useEffect, useMemo, useRef, useState } from "react";
import {
  Avatar,
  Badge,
  Body1,
  Button,
  Caption1,
  makeStyles,
  mergeClasses,
  shorthands,
  Skeleton,
  SkeletonItem,
  Spinner,
  Subtitle2,
  Text,
  Title3,
  tokens,
} from "@fluentui/react-components";
import {
  AppsRegular,
  ArrowRightRegular,
  ChatRegular,
  FolderRegular,
  SendRegular,
  ShieldCheckmarkRegular,
} from "@fluentui/react-icons";
import type { AgentProfile, ApprovalRequest, HealthDetailed, ProjectContext } from "@hermes365/contracts";
import { AgentIdentityChip } from "@hermes365/ui";
import type { AuditEventDto, Hermes365ApiClient, SkillDto } from "../api/client.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    padding: "40px 48px 48px",
    maxWidth: "1160px",
    margin: "0 auto",
    "@media (min-width: 1600px)": {
      maxWidth: "1400px",
      paddingTop: "32px",
    },
    "@media (max-width: 960px)": {
      padding: "32px 28px 40px",
    },
    "@media (max-width: 560px)": {
      padding: "24px 20px 32px",
    },
  },
  heroSection: {
    display: "flex",
    flexDirection: "column",
    gap: "16px",
  },
  titleRow: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: "12px",
    flexWrap: "wrap",
  },
  pageTitle: {
    fontSize: "24px",
    lineHeight: "32px",
    letterSpacing: "-0.02em",
  },
  serifAccent: {
    fontFamily: tokens.fontFamilyBase,
    fontStyle: "italic",
    fontWeight: tokens.fontWeightMedium,
  },
  lede: {
    color: tokens.colorNeutralForeground2,
    maxWidth: "560px",
    lineHeight: "24px",
  },
  promptWrap: {
    position: "relative",
  },
  promptCard: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "12px",
    minHeight: "60px",
    padding: "10px 10px 10px 18px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    boxShadow: tokens.shadow4,
    transitionProperty: "border-color, box-shadow, background-color",
    transitionDuration: "160ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    "@media (prefers-reduced-motion: reduce)": { transitionDuration: "0ms" },
    ":focus-within": {
      ...shorthands.borderColor(tokens.colorBrandStroke1),
      boxShadow: tokens.shadow8,
      backgroundColor: tokens.colorNeutralBackground1,
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "-2px",
    },
  },
  promptInput: {
    flex: 1,
    minHeight: "41px",
    minWidth: "140px",
    border: "none",
    outline: "none",
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    padding: "8px 0",
    "::placeholder": {
      color: tokens.colorNeutralForeground3,
    },
  },
  skillMenu: {
    position: "absolute",
    left: 0,
    right: 0,
    top: "100%",
    marginTop: "6px",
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
    zIndex: 30,
  },
  skillOption: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    width: "100%",
    minHeight: "44px",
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
  quickBlock: {
    display: "flex",
    flexDirection: "column",
    gap: "8px",
  },
  quickLabelRow: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: "12px",
    flexWrap: "wrap",
  },
  quickLabel: {
    color: tokens.colorNeutralForeground2,
    fontWeight: tokens.fontWeightSemibold,
  },
  quickPrompts: {
    display: "flex",
    gap: "8px",
    flexWrap: "wrap",
  },
  quickChip: {
    display: "inline-flex",
    alignItems: "center",
    minHeight: "40px",
    padding: "8px 14px",
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    color: tokens.colorNeutralForeground2,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase200,
    cursor: "pointer",
    transitionProperty: "background-color, color, border-color, transform",
    transitionDuration: "160ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    "@media (prefers-reduced-motion: reduce)": {
      transitionDuration: "0ms",
      ":hover": {
        transform: "none",
      },
      ":active": {
        transform: "none",
      },
    },
    ":hover": {
      boxShadow: `inset 2px 0 0 0 ${tokens.colorBrandStroke1}`,
      color: tokens.colorNeutralForeground1,
      ...shorthands.borderColor(tokens.colorNeutralStroke1Hover),
      transform: "translateY(-1px)",
    },
    ":active": { transform: "translateY(0px)" },
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "2px",
    },
    ":disabled": {
      opacity: 0.65,
      color: tokens.colorNeutralForeground3,
      cursor: "not-allowed",
      transform: "none",
    },
    ":disabled:hover": {
      transform: "none",
      backgroundColor: tokens.colorNeutralBackground2,
      color: tokens.colorNeutralForeground3,
      ...shorthands.borderColor(tokens.colorNeutralStroke2),
    },
  },
  statusSection: {
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    padding: "12px 0",
  },
  statusLine: {
    display: "flex",
    alignItems: "baseline",
    flexWrap: "wrap",
    gap: "8px 12px",
    fontVariantNumeric: "tabular-nums",
  },
  statusItem: {
    display: "inline-flex",
    alignItems: "baseline",
    gap: "6px",
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase200,
    lineHeight: "20px",
    fontVariantNumeric: "tabular-nums",
  },
  // Separator dot grouped with the following item so the status line wraps
  // between groups, never after a bare dot (375px orphan). The 12px gap here
  // plus the container's 12px column gap reproduces the previous rhythm.
  statusDot: {
    // Below 560px the glyph would lead a wrapped line; hide it and let the
    // group gap separate items (measured in screenshot audits).
    "@media (max-width: 560px)": { display: "none" },
  },
  statusSeparatorItem: {
    display: "inline-flex",
    alignItems: "baseline",
    gap: "12px",
    fontVariantNumeric: "tabular-nums",
  },
  statusValue: {
    fontFamily: tokens.fontFamilyBase,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
    fontSize: "22px",
    lineHeight: "24px",
    fontVariantNumeric: "tabular-nums",
  },
  singleColumn: {
    display: "flex",
    flexDirection: "column",
    gap: "24px",
    width: "100%",
    maxWidth: "920px",
    margin: "0 auto",
    minWidth: 0,
  },
  section: {
    display: "flex",
    flexDirection: "column",
    gap: "12px",
  },
  ruledSection: {
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    paddingTop: "20px",
  },
  sectionHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "8px",
    "& button": { whiteSpace: "nowrap", flexShrink: 0 },
    "@media (max-width: 340px)": { flexWrap: "wrap" },
  },
  sectionTitle: {
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase200,
    lineHeight: "16px",
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    color: tokens.colorNeutralForeground2,
    whiteSpace: "nowrap",
    "@media (max-width: 560px)": { whiteSpace: "normal" },
  },
  sectionSub: {
    color: tokens.colorNeutralForeground3,
    fontVariantNumeric: "tabular-nums",
  },
  list: {
    display: "flex",
    flexDirection: "column",
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    padding: "8px 8px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  compactAgentRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    width: "100%",
    minHeight: "40px",
    padding: "6px 8px",
    border: "none",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground1,
    cursor: "pointer",
    textAlign: "left",
    borderRadius: tokens.borderRadiusSmall,
    transitionProperty: "background-color, transform",
    transitionDuration: "160ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    "@media (prefers-reduced-motion: reduce)": {
      transitionDuration: "0ms",
      ":hover": { transform: "none" },
      ":active": { transform: "none" },
    },
    ":hover": {
      boxShadow: `inset 2px 0 0 0 ${tokens.colorBrandStroke1}`,
      transform: "translateY(-1px)",
    },
    ":active": { transform: "translateY(0px)" },
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "-2px",
    },
  },
  clickableRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    width: "100%",
    minHeight: "48px",
    padding: "8px 8px",
    border: "none",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground1,
    cursor: "pointer",
    textAlign: "left",
    borderRadius: tokens.borderRadiusSmall,
    transitionProperty: "background-color, transform",
    transitionDuration: "160ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    "@media (prefers-reduced-motion: reduce)": {
      transitionDuration: "0ms",
      ":hover": {
        transform: "none",
      },
      ":active": {
        transform: "none",
      },
    },
    ":hover": {
      boxShadow: `inset 2px 0 0 0 ${tokens.colorBrandStroke1}`,
      transform: "translateY(-1px)",
    },
    ":active": { transform: "translateY(0px)" },
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "-2px",
    },
  },
  emptyText: {
    color: tokens.colorNeutralForeground3,
    maxWidth: "520px",
    lineHeight: "20px",
  },
  emptyActions: {
    display: "flex",
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  visuallyHidden: {
    position: "absolute",
    width: "1px",
    height: "1px",
    margin: "-1px",
    padding: "0px",
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
    border: "0px",
  },
  mono: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: "12px",
    fontVariantNumeric: "tabular-nums",
  },
  mountIn: {
    animationName: {
      from: { opacity: 0, transform: "translateY(6px)" },
      to: { opacity: 1, transform: "translateY(0px)" },
    },
    animationDuration: "220ms",
    animationTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    animationFillMode: "backwards",
    "@media (prefers-reduced-motion: reduce)": { animationDuration: "0ms" },
  },
  // Stagger delays live in classes (not inline styles) so the reduced-motion
  // guard below can zero the delay too, since inline delays would override it and
  // flash the from-state for up to 140ms under reduced motion.
  mountIn40: {
    animationDelay: "40ms",
    "@media (prefers-reduced-motion: reduce)": { animationDelay: "0ms", animationDuration: "0ms" },
  },
  mountIn60: {
    animationDelay: "60ms",
    "@media (prefers-reduced-motion: reduce)": { animationDelay: "0ms", animationDuration: "0ms" },
  },
  mountIn80: {
    animationDelay: "80ms",
    "@media (prefers-reduced-motion: reduce)": { animationDelay: "0ms", animationDuration: "0ms" },
  },
  mountIn100: {
    animationDelay: "100ms",
    "@media (prefers-reduced-motion: reduce)": { animationDelay: "0ms", animationDuration: "0ms" },
  },
  mountIn120: {
    animationDelay: "120ms",
    "@media (prefers-reduced-motion: reduce)": { animationDelay: "0ms", animationDuration: "0ms" },
  },
  mountIn140: {
    animationDelay: "140ms",
    "@media (prefers-reduced-motion: reduce)": { animationDelay: "0ms", animationDuration: "0ms" },
  },
  mountIn160: {
    animationDelay: "160ms",
    "@media (prefers-reduced-motion: reduce)": { animationDelay: "0ms", animationDuration: "0ms" },
  },
  mountIn200: {
    animationDelay: "200ms",
    "@media (prefers-reduced-motion: reduce)": { animationDelay: "0ms", animationDuration: "0ms" },
  },
});

const QUICK_DIRECTIVES = [
  "Review my projects and flag anything blocked",
  "Summarize what needs my decision",
  "Prepare a short status update for me",
];

export interface HomeViewProps {
  health: HealthDetailed | null;
  agents: AgentProfile[];
  projects: ProjectContext[];
  approvals: ApprovalRequest[];
  auditEvents: AuditEventDto[];
  api: Hermes365ApiClient;
  onOpenAgent: (slug: string) => void;
  onQuickPromptChief: (promptText: string) => void;
  onNavigate: (view: "chief" | "projects" | "agents" | "approvals" | "diagnostics" | "notifications") => void;
}

export function HomeView({
  health,
  agents,
  projects,
  approvals,
  api,
  onOpenAgent,
  onQuickPromptChief,
  onNavigate,
}: HomeViewProps) {
  const styles = useStyles();
  const [directive, setDirective] = useState("");
  const [skills, setSkills] = useState<SkillDto[]>([]);
  const [skillsLoaded, setSkillsLoaded] = useState(false);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const [skillMenuDismissed, setSkillMenuDismissed] = useState(false);
  const [activeSkillIndex, setActiveSkillIndex] = useState(0);

  const chief = agents.find((a) => a.isChiefOfStaff) ?? agents[0];
  const specialists = agents.filter((a) => a.slug !== chief?.slug).slice(0, 6);
  const runningAgents = agents
    .filter((a) => a.slug !== chief?.slug && (a.activeRunCount > 0 || a.status === "running"))
    .sort((a, b) => b.activeRunCount - a.activeRunCount || a.displayName.localeCompare(b.displayName));

  // Count distinct skills available to the Chief of Staff (global + chief
  // profile, deduped by slug server-side; deduped again here for safety).
  // Generation-guarded: a slower earlier response must never overwrite a
  // newer chief's skills. No guessed fallback slug: until a real chief
  // profile is discovered the count stays unmeasured ("—"), never a
  // globals-only number presented as the chief's.
  const skillsGenRef = useRef(0);
  useEffect(() => {
    if (!chief?.slug) return;
    const gen = ++skillsGenRef.current;
    void api
      .listSkills(chief.slug)
      .then((loaded) => {
        if (gen !== skillsGenRef.current) return;
        setSkills(loaded);
        setSkillsLoaded(true);
        setSkillsError(null);
      })
      .catch((e) => {
        if (gen !== skillsGenRef.current) return;
        setSkillsError(e instanceof Error ? e.message : "Skills failed to load.");
      });
  }, [api, chief?.slug]);

  const skillCount = useMemo(() => new Set(skills.map((s) => s.slug)).size, [skills]);

  const slashToken = useMemo(() => {
    if (skillMenuDismissed) return null;
    const m = /(?:^|\s)\/([a-zA-Z0-9._-]*)$/.exec(directive);
    return m ? (m[1] ?? "").toLowerCase() : null;
  }, [directive, skillMenuDismissed]);

  const matchingSkills = useMemo(() => {
    if (slashToken === null) return null;
    return skills
      .filter(
        (s) =>
          !slashToken ||
          s.slug.toLowerCase().includes(slashToken) ||
          s.name.toLowerCase().includes(slashToken) ||
          s.description.toLowerCase().includes(slashToken),
      )
      .slice(0, 8);
  }, [slashToken, skills]);

  // Active skill index resets in the directive change handlers.

  const insertSkill = (skill: SkillDto) => {
    setActiveSkillIndex(0);
    setDirective((prev) =>
      prev.replace(/(?:^|\s)\/[a-zA-Z0-9._-]*$/, (match) =>
        match.startsWith(" ") ? ` /${skill.slug} ` : `/${skill.slug} `,
      ),
    );
    setSkillMenuDismissed(true);
  };

  const noAgentsDiscovered = agents.length === 0 && health !== null;
  const submitDirective = () => {
    if (noAgentsDiscovered) return;
    const trimmed = directive.trim();
    if (!trimmed) {
      onNavigate("chief");
      return;
    }
    setDirective("");
    onQuickPromptChief(trimmed);
  };

  // Reuse the Teams-card deep-link path (/approvals/<id>): ApprovalsView
  // expands, highlights, and scrolls to that approval on arrival. App
  // recomputes its deep-link id when the active view changes, so pushing
  // the path before navigating is enough; no prop contract changes.
  const openApproval = (id: string) => {
    if (typeof window !== "undefined") {
      const base = window.location.pathname.replace(/\/+$/, "").replace(/\/approvals\/[^/]+$/, "");
      window.history.pushState(null, "", `${base}/approvals/${encodeURIComponent(id)}`);
    }
    onNavigate("approvals");
  };

  const measuredAgents = health?.discoveredAgentsCount.value ?? null;
  const measuredRuns = health?.activeRunsCount.value ?? null;
  const hasUnmeasuredCounts = measuredAgents === null || measuredRuns === null || !skillsLoaded;

  return (
    <div className={styles.page}>
      <div className={styles.singleColumn}>
        <section className={mergeClasses(styles.heroSection, styles.mountIn)} aria-label="Brief Chief of Staff">
          <div className={styles.titleRow}>
            <Title3 as="h1" className={styles.pageTitle}>
              What should your <em className={styles.serifAccent}>agents</em> work on?
            </Title3>
            {health ? (
              <Caption1 className={styles.subtle}>
                {health.tunnel.connected ? "Connected through Teams" : "Working locally"}
                {health.hermes.hermesVersion ? ` · Hermes ${health.hermes.hermesVersion}` : null}
              </Caption1>
            ) : (
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <Spinner size="tiny" label="Connecting to Hermes" />
                <Caption1 className={styles.subtle}>Connecting to Hermes… one moment.</Caption1>
              </div>
            )}
          </div>

          <Body1 className={styles.lede}>
            Give your Chief of Staff a job. They’ll brief the right specialists and bring back anything that needs your
            word.
          </Body1>

          <div className={styles.promptWrap}>
            <div className={styles.promptCard}>
              <ChatRegular style={{ color: tokens.colorBrandForeground1, flexShrink: 0 }} aria-hidden="true" />
              <input
                type="text"
                disabled={noAgentsDiscovered}
                className={styles.promptInput}
                placeholder={`Ask ${chief?.displayName ?? "Chief of Staff"}…`}
                aria-label="Ask Chief of Staff"
                aria-describedby={noAgentsDiscovered ? "home-no-agents-hint" : undefined}
                role="combobox"
                aria-haspopup="listbox"
                aria-expanded={matchingSkills !== null && matchingSkills.length > 0}
                aria-controls="home-skill-listbox"
                aria-activedescendant={
                  matchingSkills?.[activeSkillIndex]
                    ? `home-skill-${matchingSkills[activeSkillIndex]?.slug}`
                    : undefined
                }
                autoComplete="off"
                value={directive}
                onChange={(e) => {
                  setDirective(e.target.value);
                  setActiveSkillIndex(0);
                  setSkillMenuDismissed(false);
                  if (e.target.value.includes("/") && skills.length === 0) {
                    void api
                      .listSkills(chief?.slug ?? "chief-of-staff")
                      .then((loaded) => {
                        setSkills(loaded);
                        setSkillsLoaded(true);
                        setSkillsError(null);
                      })
                      .catch((e) => setSkillsError(e instanceof Error ? e.message : "Skills failed to load."));
                  }
                }}
                onKeyDown={(e) => {
                  if (matchingSkills && matchingSkills.length > 0) {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setActiveSkillIndex((i) => (i + 1) % matchingSkills.length);
                      return;
                    }
                    if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setActiveSkillIndex((i) => (i - 1 + matchingSkills.length) % matchingSkills.length);
                      return;
                    }
                    if (e.key === "Tab") {
                      // Close the menu and let focus continue. Never trap Tab here.
                      setSkillMenuDismissed(true);
                      return;
                    }
                    if (e.key === "Enter") {
                      e.preventDefault();
                      const chosen = matchingSkills[activeSkillIndex] ?? matchingSkills[0];
                      if (chosen) insertSkill(chosen);
                      return;
                    }
                    if (e.key === "Escape") {
                      e.preventDefault();
                      setSkillMenuDismissed(true);
                      return;
                    }
                  }
                  if (e.key === "Enter") {
                    e.preventDefault();
                    submitDirective();
                  }
                }}
              />
              <Button
                size="small"
                appearance="subtle"
                icon={<AppsRegular />}
                disabled={noAgentsDiscovered}
                aria-describedby={noAgentsDiscovered ? "home-no-agents-hint" : undefined}
                style={{
                  minHeight: "44px",
                  color: noAgentsDiscovered ? tokens.colorNeutralForeground3 : undefined,
                }}
                onClick={() => {
                  setDirective((prev) => (prev.endsWith("/") ? prev : `${prev ? `${prev} ` : ""}/`));
                  setSkillMenuDismissed(false);
                  if (skills.length === 0) {
                    void api
                      .listSkills(chief?.slug ?? "chief-of-staff")
                      .then((loaded) => {
                        setSkills(loaded);
                        setSkillsLoaded(true);
                        setSkillsError(null);
                      })
                      .catch((e) => setSkillsError(e instanceof Error ? e.message : "Skills failed to load."));
                  }
                }}
              >
                Skills{skillCount > 0 ? ` (${skillCount})` : ""}
              </Button>
              <Button
                appearance="primary"
                size="small"
                icon={<SendRegular />}
                disabled={noAgentsDiscovered}
                aria-label={chief ? `Brief ${chief.displayName}` : "Brief Chief of Staff"}
                aria-describedby={noAgentsDiscovered ? "home-no-agents-hint" : undefined}
                style={{
                  minHeight: "44px",
                  color: noAgentsDiscovered ? tokens.colorNeutralForeground3 : undefined,
                }}
                onClick={submitDirective}
              >
                Brief
              </Button>
            </div>

            {matchingSkills !== null && (
              <div className={styles.skillMenu} role="listbox" id="home-skill-listbox" aria-label="Hermes skills">
                <div
                  style={{
                    padding: "2px 8px 4px",
                    display: "flex",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: "4px 12px",
                  }}
                >
                  <Caption1 className={styles.subtle}>Skills: Enter to add, Tab to move on</Caption1>
                  {skillsLoaded || matchingSkills.length > 0 ? (
                    <Caption1 className={styles.subtle}>{matchingSkills.length} shown</Caption1>
                  ) : null}
                </div>
                {matchingSkills.length === 0 ? (
                  <Caption1
                    className={styles.subtle}
                    style={{ padding: "8px" }}
                    role={skillsError ? "status" : undefined}
                  >
                    {skillsError
                      ? `Skills couldn't load (${skillsError}). Press Escape — global skills may still work by name.`
                      : skillsLoaded
                        ? "No matching skills. Try fewer letters, or keep typing your request."
                        : "Loading skills… press Escape and try again in a moment."}
                  </Caption1>
                ) : (
                  matchingSkills.map((skill, idx) => (
                    <button
                      key={`${skill.scope}-${skill.slug}`}
                      id={`home-skill-${skill.slug}`}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={idx === activeSkillIndex}
                      className={mergeClasses(styles.skillOption, idx === activeSkillIndex && styles.skillOptionActive)}
                      onMouseEnter={() => setActiveSkillIndex(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        insertSkill(skill);
                      }}
                    >
                      <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                        <Text weight="semibold" size={200} block truncate wrap={false} title={`/${skill.slug}`}>
                          /{skill.slug}
                        </Text>
                        <Caption1 className={styles.subtle} truncate wrap={false}>
                          {skill.description || skill.name}
                        </Caption1>
                      </div>
                      <Badge appearance="tint" size="small" style={{ flexShrink: 0 }}>
                        {skill.scope}
                      </Badge>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {agents.length === 0 && (
            <Caption1 id="home-no-agents-hint" className={styles.subtle}>
              No agent profiles discovered yet. Briefs need a running Hermes gateway.{" "}
              <a
                href="#diagnostics"
                style={{
                  color: tokens.colorBrandForegroundLink,
                  textDecorationLine: "underline",
                  textUnderlineOffset: "3px",
                }}
              >
                Check Diagnostics
              </a>{" "}
              if this persists.
            </Caption1>
          )}

          <div className={styles.quickBlock}>
            <div className={styles.quickLabelRow}>
              <Caption1 className={styles.quickLabel}>Start with</Caption1>
              <Caption1 className={styles.subtle}>
                {noAgentsDiscovered ? "Add an agent profile to enable briefs" : "Enter to send · / for skills"}
              </Caption1>
            </div>
            <div className={styles.quickPrompts}>
              {QUICK_DIRECTIVES.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={styles.quickChip}
                  disabled={noAgentsDiscovered}
                  aria-describedby={noAgentsDiscovered ? "home-no-agents-hint" : undefined}
                  onClick={() => onQuickPromptChief(item)}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section
          className={mergeClasses(styles.statusSection, styles.mountIn, styles.mountIn40)}
          aria-label="Live workspace status"
        >
          {!health ? (
            <div
              role="status"
              aria-label="Loading live counts"
              style={{ display: "flex", flexDirection: "column", gap: "8px" }}
            >
              <Skeleton aria-hidden="true">
                <SkeletonItem style={{ height: "20px", width: "300px", maxWidth: "100%" }} />
              </Skeleton>
              <Caption1 className={styles.subtle}>Loading live counts… they’ll appear here in a moment.</Caption1>
            </div>
          ) : (
            <>
              <div className={styles.statusLine}>
                <span className={styles.statusItem}>
                  <span className={styles.statusValue}>{measuredAgents ?? "—"}</span>
                  <Caption1 className={styles.subtle}>{measuredAgents === 1 ? "agent" : "agents"}</Caption1>
                </span>
                <span className={styles.statusSeparatorItem}>
                  <span aria-hidden="true" className={mergeClasses(styles.subtle, styles.statusDot)}>
                    ·
                  </span>
                  <span className={styles.statusItem} title="Distinct skills available to your Chief of Staff">
                    <span className={styles.visuallyHidden}>Distinct skills available to your Chief of Staff:</span>
                    <span className={styles.statusValue}>{skillsLoaded ? skillCount : "—"}</span>
                    <Caption1 className={styles.subtle}>
                      {skillsLoaded && skillCount === 1 ? "skill" : "skills"}
                    </Caption1>
                  </span>
                </span>
                <span className={styles.statusSeparatorItem}>
                  <span aria-hidden="true" className={mergeClasses(styles.subtle, styles.statusDot)}>
                    ·
                  </span>
                  <span className={styles.statusItem}>
                    <span className={styles.statusValue}>{measuredRuns ?? "—"}</span>
                    <Caption1 className={styles.subtle}>{measuredRuns === 1 ? "active run" : "active runs"}</Caption1>
                  </span>
                </span>
              </div>
              {hasUnmeasuredCounts && (
                <Caption1 className={styles.subtle} style={{ display: "block", marginTop: "6px" }}>
                  Counts marked “—” aren’t measured yet.
                </Caption1>
              )}
            </>
          )}
        </section>

        <section className={mergeClasses(styles.section, styles.mountIn, styles.mountIn80)}>
          <div className={styles.sectionHeader}>
            <Subtitle2 as="h2" className={styles.sectionTitle}>
              Waiting for your word ({approvals.length})
            </Subtitle2>
            <Button
              appearance="subtle"
              size="small"
              style={{ minHeight: "41px" }}
              onClick={() => onNavigate("approvals")}
            >
              Open queue
            </Button>
          </div>
          {approvals.length === 0 ? (
            <Body1 className={styles.emptyText}>
              All clear. Nothing is waiting on you. New requests will appear here first.
            </Body1>
          ) : (
            <>
              <Caption1 className={styles.subtle}>Nothing moves until you say so.</Caption1>
              <div className={styles.list}>
                {approvals.slice(0, 4).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={styles.clickableRow}
                    onClick={() => openApproval(item.id)}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
                      <ShieldCheckmarkRegular
                        aria-hidden="true"
                        style={{ color: tokens.colorPaletteMarigoldForeground1, flexShrink: 0 }}
                      />
                      <div style={{ minWidth: 0 }}>
                        <Text weight="medium" size={300} block truncate wrap={false} title={item.summary}>
                          {item.summary}
                        </Text>
                        <Caption1
                          className={styles.subtle}
                          truncate
                          wrap={false}
                          title={`${item.profileSlug} · ${item.resourceTarget}`}
                        >
                          {item.profileSlug} · {item.resourceTarget}
                        </Caption1>
                      </div>
                    </div>
                    <Badge
                      appearance="tint"
                      style={{ flexShrink: 0 }}
                      color={item.riskLevel === "high" || item.riskLevel === "critical" ? "danger" : "warning"}
                    >
                      {item.riskLevel}
                    </Badge>
                  </button>
                ))}
              </div>
            </>
          )}
        </section>

        <section className={mergeClasses(styles.section, styles.mountIn, styles.mountIn120)}>
          <div className={styles.sectionHeader}>
            <Subtitle2 as="h2" className={styles.sectionTitle}>
              Active projects ({projects.length})
            </Subtitle2>
            <Button
              appearance="subtle"
              size="small"
              style={{ minHeight: "41px" }}
              onClick={() => onNavigate("projects")}
            >
              All projects
            </Button>
          </div>
          {projects.length === 0 ? (
            health ? (
              <>
                <Body1 className={styles.emptyText}>
                  {noAgentsDiscovered
                    ? "No projects yet. Connect a gateway with agent profiles first. Projects appear here once agents are discovered."
                    : "No projects yet. Ask your Chief of Staff above to start the first one. It will show up here."}
                </Body1>
                <div className={styles.emptyActions}>
                  <Button
                    appearance="secondary"
                    size="small"
                    style={{ minHeight: "41px" }}
                    onClick={() => onNavigate(noAgentsDiscovered ? "diagnostics" : "chief")}
                  >
                    {noAgentsDiscovered ? "Check Diagnostics" : "Ask your Chief of Staff"}
                  </Button>
                </div>
              </>
            ) : (
              <div
                role="status"
                aria-label="Loading projects"
                style={{ display: "flex", flexDirection: "column", gap: "8px" }}
              >
                {[0, 1, 2].map((n) => (
                  <Skeleton key={`project-skeleton-${n}`} aria-hidden="true">
                    <SkeletonItem style={{ height: "40px", width: "100%" }} />
                  </Skeleton>
                ))}
                <Caption1 className={styles.subtle}>Loading your projects…</Caption1>
              </div>
            )
          ) : (
            <div className={styles.list}>
              {projects.slice(0, 6).map((p) => (
                <button key={p.id} type="button" className={styles.clickableRow} onClick={() => onNavigate("projects")}>
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
                    <FolderRegular
                      aria-hidden="true"
                      style={{ color: tokens.colorNeutralForeground2, flexShrink: 0 }}
                    />
                    <div style={{ minWidth: 0 }}>
                      <Text weight="medium" size={300} block truncate wrap={false} title={p.name}>
                        {p.name}
                      </Text>
                      <Caption1
                        className={styles.subtle}
                        title={p.description || p.slug}
                        style={{
                          display: "-webkit-box",
                          WebkitLineClamp: 3,
                          WebkitBoxOrient: "vertical",
                          overflow: "hidden",
                          overflowWrap: "anywhere",
                        }}
                      >
                        {p.description || p.slug}
                      </Caption1>
                    </div>
                  </div>
                  <Badge appearance="tint" size="small" style={{ flexShrink: 0 }}>
                    {p.status}
                  </Badge>
                </button>
              ))}
            </div>
          )}
        </section>

        {chief && (
          <section
            className={mergeClasses(styles.section, styles.ruledSection, styles.mountIn, styles.mountIn160)}
            aria-label="Your Chief of Staff"
          >
            <div style={{ display: "flex", alignItems: "center", gap: "16px", flexWrap: "wrap" }}>
              <AgentIdentityChip agent={chief} />
              <Body1 className={styles.emptyText} style={{ flex: "1 1 240px", margin: 0 }}>
                {chief.description ||
                  "Your first point of contact. They coordinate the specialists and bring decisions to you."}
              </Body1>
              <Button
                appearance="outline"
                size="small"
                icon={<ArrowRightRegular />}
                iconPosition="after"
                style={{ minHeight: "41px", flexShrink: 0 }}
                onClick={() => onOpenAgent(chief.slug)}
              >
                Open Chief of Staff
              </Button>
            </div>
          </section>
        )}

        <section className={mergeClasses(styles.section, styles.ruledSection, styles.mountIn, styles.mountIn200)}>
          <div className={styles.sectionHeader}>
            <Subtitle2 as="h2" className={styles.sectionTitle}>
              Your agents
            </Subtitle2>
            {agents.length > 0 && (
              <Button
                appearance="subtle"
                size="small"
                style={{ minHeight: "41px" }}
                onClick={() => onNavigate("agents")}
              >
                Browse all ({agents.length})
              </Button>
            )}
          </div>
          {runningAgents.length > 0 && (
            <Caption1 className={styles.sectionSub}>
              {runningAgents.length === 1 ? "1 agent working now" : `${runningAgents.length} agents working now`}
            </Caption1>
          )}
          {specialists.length === 0 ? (
            health ? (
              <>
                <Body1 className={styles.emptyText}>
                  No specialists found yet. They’ll appear here once profiles are discovered.
                </Body1>
                <div className={styles.emptyActions}>
                  <Button
                    appearance="subtle"
                    size="small"
                    style={{ minHeight: "41px" }}
                    onClick={() => onNavigate(agents.length === 0 ? "diagnostics" : "agents")}
                  >
                    {agents.length === 0 ? "Check Diagnostics" : "Browse the agent directory"}
                  </Button>
                </div>
              </>
            ) : (
              <div
                role="status"
                aria-label="Loading agents"
                style={{ display: "flex", flexDirection: "column", gap: "8px" }}
              >
                {[0, 1, 2].map((n) => (
                  <Skeleton key={`agent-skeleton-${n}`} aria-hidden="true">
                    <SkeletonItem style={{ height: "44px", width: "100%" }} />
                  </Skeleton>
                ))}
                <Caption1 className={styles.subtle}>Loading your agents…</Caption1>
              </div>
            )
          ) : runningAgents.length > 0 ? (
            <>
              <div className={styles.list}>
                {runningAgents.slice(0, 3).map((agent) => (
                  <button
                    key={agent.slug}
                    type="button"
                    className={styles.compactAgentRow}
                    onClick={() => onOpenAgent(agent.slug)}
                  >
                    <AgentIdentityChip agent={agent} compact />
                    <span style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
                      <Caption1 className={styles.sectionSub}>
                        {agent.activeRunCount > 0 ? `${agent.activeRunCount} running` : "Running"}
                      </Caption1>
                      <ArrowRightRegular
                        aria-hidden="true"
                        style={{ color: tokens.colorNeutralForeground3, flexShrink: 0 }}
                      />
                    </span>
                  </button>
                ))}
              </div>
              {runningAgents.length > 3 && (
                <Caption1 className={styles.subtle} style={{ marginTop: "6px" }}>
                  {`and ${runningAgents.length - 3} more running — open Agents to see all`}
                </Caption1>
              )}
            </>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
              <span aria-hidden="true" style={{ display: "inline-flex" }}>
                {specialists.slice(0, 5).map((agent, idx) => (
                  <span key={agent.slug} style={{ marginLeft: idx === 0 ? 0 : "-8px", display: "inline-flex" }}>
                    <Avatar name={agent.displayName} size={28} color="colorful" />
                  </span>
                ))}
              </span>
              <Caption1 className={styles.subtle}>{agents.length} agents ready</Caption1>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
