import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Badge,
  Button,
  Caption1,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  makeStyles,
  mergeClasses,
  shorthands,
  Spinner,
  Text,
  Toast,
  ToastBody,
  Toaster,
  ToastTitle,
  tokens,
  Tooltip,
  useToastController,
} from "@fluentui/react-components";
import {
  AlertFilled,
  AlertRegular,
  AppsFilled,
  AppsRegular,
  BookOpenFilled,
  BookOpenRegular,
  ChatFilled,
  ChatRegular,
  ClockFilled,
  ClockRegular,
  FolderFilled,
  FolderRegular,
  HomeFilled,
  HomeRegular,
  KeyboardRegular,
  MoreHorizontalRegular,
  PanelLeftContractRegular,
  PanelLeftExpandRegular,
  PauseRegular,
  PeopleTeamFilled,
  PeopleTeamRegular,
  PlayRegular,
  SearchRegular,
  SettingsFilled,
  SettingsRegular,
  ShieldCheckmarkFilled,
  ShieldCheckmarkRegular,
  TaskListSquareLtrRegular,
} from "@fluentui/react-icons";
import type { AgentProfile, ApprovalRequest, HealthDetailed, ProjectContext } from "@hermes365/contracts";
import { ErrorBoundary, HermesThemeProvider, StatusPill, type CommandItem, type TeamsThemeMode } from "@hermes365/ui";
import { ApiError, GRAPH_SCOPES, Hermes365ApiClient, type AuditEventDto } from "./api/client.js";
import { HermesAuthClient, detectStandaloneThemeMode, initializeTeamsHost } from "./auth/teams-auth.js";
const HomeView = lazy(() => import("./views/HomeView.js").then((m) => ({ default: m.HomeView })));
const AgentDirectoryView = lazy(() =>
  import("./views/AgentDirectoryView.js").then((m) => ({ default: m.AgentDirectoryView })),
);
const ConversationView = lazy(() =>
  import("./views/ConversationView.js").then((m) => ({ default: m.ConversationView })),
);
const ApprovalsView = lazy(() => import("./views/ApprovalsView.js").then((m) => ({ default: m.ApprovalsView })));
const DiagnosticsView = lazy(() => import("./views/DiagnosticsView.js").then((m) => ({ default: m.DiagnosticsView })));
const ProjectsView = lazy(() => import("./views/ProjectsView.js").then((m) => ({ default: m.ProjectsView })));
const ChannelConfigView = lazy(() =>
  import("./views/ChannelConfigView.js").then((m) => ({ default: m.ChannelConfigView })),
);
const KnowledgeView = lazy(() => import("./views/KnowledgeView.js").then((m) => ({ default: m.KnowledgeView })));
const AutomationsView = lazy(() => import("./views/AutomationsView.js").then((m) => ({ default: m.AutomationsView })));
const NotificationsView = lazy(() =>
  import("./views/NotificationsView.js").then((m) => ({ default: m.NotificationsView })),
);
const CapabilitiesView = lazy(() =>
  import("./views/CapabilitiesView.js").then((m) => ({ default: m.CapabilitiesView })),
);
const ModelPickerDialog = lazy(() =>
  import("./components/ModelPickerDialog.js").then((m) => ({ default: m.ModelPickerDialog })),
);
// Lazy: palette code (~12KB) stays out of the shell bundle until first open
// (bundle-diet pass, round 3). Mounted permanently after first open so its
// internal focus-restore lifecycle is preserved.
const CommandPalette = lazy(() => import("@hermes365/ui").then((m) => ({ default: m.CommandPalette })));
const RunView = lazy(() => import("./views/RunView.js").then((m) => ({ default: m.RunView })));
const KanbanView = lazy(() => import("./views/KanbanView.js").then((m) => ({ default: m.KanbanView })));

export type ActiveView =
  | "home"
  | "chief"
  | "projects"
  | "agents"
  | "capabilities"
  | "kanban"
  | "conversation"
  | "approvals"
  | "knowledge"
  | "automations"
  | "notifications"
  | "diagnostics"
  | "runs"
  | "channel-config";

const VALID_VIEWS: readonly ActiveView[] = [
  "home",
  "chief",
  "projects",
  "agents",
  "capabilities",
  "kanban",
  "conversation",
  "approvals",
  "knowledge",
  "automations",
  "notifications",
  "diagnostics",
  "runs",
  "channel-config",
];

function resolveInitialView(): ActiveView {
  if (typeof window === "undefined") return "home";
  const path = window.location.pathname;
  const hash = window.location.hash.replace(/^#/, "") as ActiveView;
  if (hash && VALID_VIEWS.includes(hash)) return hash;
  if (path.includes("channel-config")) return "channel-config";
  if (path.includes("/runs/")) return "runs";
  if (path.includes("chief-of-staff")) return "chief";
  if (path.includes("approvals")) return "approvals";
  return "home";
}

// Teams static tabs deep-link by PATH (/app/chief-of-staff, /app/approvals):
// inside those tabs the Teams tab strip is the navigation, so the in-app
// rail hides (two competing navs desync their selection state). Hash-only
// entry (/app/#approvals) is the full Workspace app and keeps the rail.
function resolveTabMode(): ActiveView | null {
  if (typeof window === "undefined") return null;
  const path = window.location.pathname;
  if (path.includes("chief-of-staff")) return "chief";
  if (path.includes("/approvals")) return "approvals";
  return null;
}

const VIEW_TITLES: Record<ActiveView, string> = {
  home: "Home",
  chief: "Chief of Staff",
  projects: "Projects",
  agents: "Agents",
  capabilities: "Capabilities",
  kanban: "Kanban",
  conversation: "Agent Conversation",
  approvals: "Approvals",
  knowledge: "Knowledge",
  automations: "Automations",
  notifications: "Notifications",
  diagnostics: "Settings & Diagnostics",
  runs: "Run details",
  "channel-config": "Channel Configuration",
};

// Every row here must be a shortcut that works today: the
// dialog is a promise; keep it in sync with the palette, composer, and
// dialog handlers. ⌘K toggle: this file; ↑↓/Enter/Esc: CommandPalette
// (packages/ui) + Dialog default; "/" skills and Enter-to-send: composers.
const SHORTCUT_ROWS: readonly { description: string; keys: string }[] = [
  { description: "Open the command palette", keys: "⌘K / Ctrl K" },
  { description: "Move through palette results", keys: "↑ ↓" },
  { description: "Open the selected palette result", keys: "Enter" },
  { description: "Close palette, dialogs, and menus", keys: "Esc" },
  { description: "Add a skill in the composer", keys: "/" },
  { description: "Send your message", keys: "Enter" },
  { description: "Move between controls", keys: "Tab / Shift+Tab" },
  { description: "Show this shortcuts list", keys: "?" },
];

const useStyles = makeStyles({
  shell: {
    display: "flex",
    // dvh tracks mobile browser chrome (vh hides content behind it).
    height: "100dvh",
    width: "100vw",
    backgroundColor: tokens.colorNeutralBackground3,
    color: tokens.colorNeutralForeground1,
    overflow: "hidden",
  },
  skipLink: {
    position: "fixed",
    left: "8px",
    top: "-56px",
    zIndex: 100,
    display: "inline-flex",
    alignItems: "center",
    minHeight: "44px",
    padding: "8px 16px",
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorBrandForeground1,
    borderRadius: tokens.borderRadiusMedium,
    transitionProperty: "top",
    transitionDuration: "140ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    ":focus": {
      top: "8px",
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "2px",
    },
    "@media (prefers-reduced-motion: reduce)": { transitionDuration: "0ms" },
  },
  errorBanner: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    flexWrap: "wrap",
    padding: "12px 16px",
    margin: "12px 20px 8px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteRedBackground1,
    color: tokens.colorPaletteRedForeground1,
  },
  rail: {
    width: "248px",
    flexShrink: 0,
    overflowY: "auto",
    backgroundColor: tokens.colorNeutralBackground3,
    display: "flex",
    flexDirection: "column",
    padding: "16px 12px",
    gap: "4px",
    transitionProperty: "width",
    transitionDuration: "160ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    userSelect: "none",
    "@media (prefers-reduced-motion: reduce)": { transitionDuration: "0ms" },
    // Mobile: the rail becomes a bottom tab bar (primary views + Approvals
    // + More→palette; remaining views stay one tap away in the palette).
    // Labels stay visible (navCollapsed is forced false under 640px in JS).
    "@media (max-width: 640px)": {
      position: "fixed",
      left: "0",
      right: "0",
      bottom: "0",
      top: "auto",
      width: "100%",
      boxSizing: "border-box",
      flexDirection: "row",
      alignItems: "stretch",
      padding: "6px 6px calc(6px + env(safe-area-inset-bottom))",
      borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
      zIndex: 60,
    },
  },
  // ≤640px only: Approvals shortcut + More (palette). Desktop: not rendered
  // visually (display none keeps it out of tab order and the a11y tree).
  mobileRailExtras: {
    display: "none",
    "@media (max-width: 640px)": { display: "flex", gap: "2px", flexShrink: 0 },
  },
  mobileHidden: {
    "@media (max-width: 640px)": { display: "none" },
  },
  railCollapsed: {
    width: "68px",
    alignItems: "center",
  },
  brandRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "2px 4px 14px",
    minHeight: "44px",
  },
  brandMark: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    minWidth: 0,
  },
  brandBadge: {
    width: "28px",
    height: "28px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorBrandBackground,
    color: tokens.colorNeutralForegroundOnBrand,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontFamily: tokens.fontFamilyBase,
    fontStyle: "italic",
    fontWeight: tokens.fontWeightBold,
    fontSize: "16px",
    flexShrink: 0,
  },
  brandSerif: {
    fontFamily: tokens.fontFamilyBase,
    fontStyle: "italic",
    fontWeight: tokens.fontWeightMedium,
  },
  navEyebrow: {
    fontSize: "11px",
    lineHeight: "16px",
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    color: tokens.colorNeutralForeground3,
    fontVariantNumeric: "tabular-nums",
    padding: "0 10px 6px",
  },
  navGroup: {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    width: "100%",
    flexShrink: 0,
    "@media (max-width: 640px)": {
      flexDirection: "row",
      flex: "1 1 auto",
      width: "auto",
      justifyContent: "space-around",
    },
  },
  navSep: {
    border: "none",
    height: "1px",
    flexShrink: 0,
    flexGrow: 0,
    backgroundColor: tokens.colorNeutralStroke2,
    margin: "10px 10px 12px",
  },
  navItem: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    gap: "12px",
    width: "100%",
    height: "44px",
    minHeight: "44px",
    padding: "0 12px",
    borderRadius: tokens.borderRadiusMedium,
    border: "none",
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground2,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightRegular,
    cursor: "pointer",
    textAlign: "left",
    // No background-color transition: sampling mid-fade during theme/active
    // switches transiently fails contrast (axe catches the blend).
    transitionProperty: "color, transform",
    transitionDuration: "140ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    "@media (prefers-reduced-motion: reduce)": { transitionDuration: "0ms", ":active": { transform: "none" } },
    // Bottom-bar anatomy ≤640px: icon over label, full-slot tap target.
    "@media (max-width: 640px)": {
      flexDirection: "column",
      justifyContent: "center",
      gap: "3px",
      height: "auto",
      minHeight: "52px",
      width: "auto",
      flex: "1 1 0",
      padding: "6px 2px",
    },
    ":hover": {
      // No hover background: Background1Hover maps to bright cyan in HC,
      // where white text on it is ~1.5:1. Color shift alone signals hover.
      color: tokens.colorNeutralForeground1,
    },
    ":active": { transform: "translateY(1px)" },
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "-2px",
    },
  },
  navItemCollapsed: {
    justifyContent: "center",
    padding: "0",
    width: "44px",
    height: "44px",
  },
  navCollapsedBadge: {
    position: "absolute",
    top: "3px",
    right: "3px",
    minWidth: "16px",
    height: "16px",
    padding: "0 4px",
    borderRadius: "8px",
    backgroundColor: tokens.colorPaletteRedForeground1,
    color: tokens.colorNeutralForegroundOnBrand,
    fontSize: "10px",
    fontWeight: tokens.fontWeightBold,
    lineHeight: "16px",
    textAlign: "center",
    fontVariantNumeric: "tabular-nums",
    flexShrink: 0,
  },
  navItemActive: {
    // Transparent over the nav canvas + Foreground1 text passes in all three
    // Teams themes by construction (the same pairing inactive items use).
    // Every filled candidate fails HC: brand/hover/selected backgrounds all
    // map to bright cyan (#1AEBFF) there, and white text on cyan is ~1.5:1.
    // Brand presence is kept via the left bar in BrandStroke1 instead.
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground1,
    fontWeight: tokens.fontWeightSemibold,
    "::before": {
      content: '""',
      position: "absolute",
      left: "0px",
      top: "8px",
      bottom: "8px",
      width: "3px",
      borderRadius: "2px",
      backgroundColor: tokens.colorBrandStroke1,
    },
  },
  navIcon: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: "18px",
    flexShrink: 0,
  },
  navIconActive: {
    color: tokens.colorNeutralForeground1,
  },
  navLabel: {
    flex: 1,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    "@media (max-width: 640px)": { flex: "0 1 auto", fontSize: tokens.fontSizeBase200 },
  },
  navCount: {
    color: tokens.colorNeutralForeground3,
    fontVariantNumeric: "tabular-nums",
    fontSize: tokens.fontSizeBase200,
    // Counts crowd the bottom bar; the danger badge (approvals) stays.
    "@media (max-width: 640px)": { display: "none" },
  },
  navCountActive: {
    color: tokens.colorNeutralForeground1,
  },
  railFooter: {
    marginTop: "auto",
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    paddingTop: "12px",
    width: "100%",
  },
  canvasFrame: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    minHeight: 0,
    paddingTop: "12px",
    paddingRight: "12px",
    // Clear the fixed bottom tab bar (incl. safe-area inset).
    "@media (max-width: 640px)": { paddingBottom: "calc(76px + env(safe-area-inset-bottom))" },
  },
  canvasSurface: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    minHeight: 0,
    backgroundColor: tokens.colorNeutralBackground1,
    borderTopLeftRadius: tokens.borderRadiusLarge,
    borderTopRightRadius: tokens.borderRadiusLarge,
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    borderLeft: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRight: `1px solid ${tokens.colorNeutralStroke2}`,
    overflow: "hidden",
  },
  topBar: {
    height: "52px",
    flexShrink: 0,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "0 24px",
    gap: "16px",
    backgroundColor: tokens.colorNeutralBackground1,
    "@media (max-width: 560px)": { padding: "0 12px", gap: "8px" },
  },
  searchTrigger: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    height: "40px",
    minHeight: "40px",
    minWidth: "0px",
    maxWidth: "380px",
    flex: "1 1 auto",
    padding: "0 12px",
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    backgroundColor: tokens.colorNeutralBackground2,
    color: tokens.colorNeutralForeground2,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase200,
    cursor: "pointer",
    textAlign: "left",
    transitionProperty: "border-color, background-color, transform",
    transitionDuration: "120ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    "@media (prefers-reduced-motion: reduce)": { transitionDuration: "0ms", ":active": { transform: "none" } },
    ":hover": {
      boxShadow: `inset 2px 0 0 0 ${tokens.colorBrandStroke1}`,
      ...shorthands.borderColor(tokens.colorNeutralStroke1Hover),
      color: tokens.colorNeutralForeground2,
    },
    ":active": { transform: "translateY(1px)" },
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
    },
  },
  kbd: {
    marginLeft: "auto",
    padding: "1px 5px",
    borderRadius: tokens.borderRadiusSmall,
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: "11px",
    fontFamily: tokens.fontFamilyMonospace,
    color: tokens.colorNeutralForeground3,
  },
  shortcutList: {
    display: "flex",
    flexDirection: "column",
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  shortcutRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "16px",
    padding: "9px 0",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  shortcutKey: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: "12px",
    padding: "2px 7px",
    borderRadius: tokens.borderRadiusSmall,
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    backgroundColor: tokens.colorNeutralBackground2,
    color: tokens.colorNeutralForeground2,
    whiteSpace: "nowrap",
    flexShrink: 0,
  },
  topActions: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    flexShrink: 0,
    minWidth: "0px",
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
  loadingView: {
    display: "flex",
    justifyContent: "center",
    padding: "48px 24px",
  },
  body: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    backgroundColor: tokens.colorNeutralBackground1,
  },
  // Mount transition for the active view: fade + 4px rise on remount
  // (keyed by activeView below). Transform/opacity only; fill backwards so
  // no transform persists after the animation (no containing-block side
  // effects for view descendants).
  viewTransition: {
    height: "100%",
    animationName: {
      from: { opacity: 0, transform: "translateY(4px)" },
      to: { opacity: 1, transform: "translateY(0px)" },
    },
    animationDuration: "180ms",
    animationTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    animationFillMode: "backwards",
    "@media (prefers-reduced-motion: reduce)": { animationDuration: "0ms" },
  },
});

interface NavDef {
  id: ActiveView;
  label: string;
  icon: ReactNode;
  activeIcon: ReactNode;
  count?: number;
  dangerBadge?: number;
}

type RefreshTarget = "health" | "agents" | "projects" | "approvals" | "audit";

/**
 * Server event taxonomy → refreshData subsets. Mutations are audit-logged
 * server-side, so audit rides along with most subsets; kanban/discussion
 * events only change the audit trail at this level (their views subscribe
 * separately). Unknown types fall back to a full refresh (future-proof).
 */
function refreshTargetsForEvent(type: string): RefreshTarget[] {
  if (type.startsWith("approval.")) return ["approvals", "audit"];
  if (type === "agent.model_updated") return ["agents", "audit"];
  if (type === "project.updated" || type === "worktree.updated") return ["projects", "audit"];
  if (type.startsWith("kanban.") || type.startsWith("discussion.")) return ["audit"];
  if (type.startsWith("system.") || type === "config.updated") return ["health", "audit"];
  return ["health", "agents", "projects", "approvals", "audit"];
}

/** Malformed % escapes in a crafted deep link must not throw during render. */
function safeDecodeURIComponent(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function WorkspaceShell() {
  const styles = useStyles();
  // Seed synchronously from media/persisted preference (audit UI-1) so
  // standalone dark/HC users never see a light first paint; inside Teams the
  // host theme overrides via initializeTeamsHost once known.
  const [themeMode, setThemeMode] = useState<TeamsThemeMode>(() => detectStandaloneThemeMode());
  // Interface density: comfortable is the default (fresh profiles and any
  // unreadable/invalid stored value land there); compact persists across
  // sessions via localStorage.
  const [density, setDensity] = useState<"comfortable" | "compact">(() => {
    try {
      return window.localStorage.getItem("hermes365-density") === "compact" ? "compact" : "comfortable";
    } catch {
      return "comfortable";
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem("hermes365-density", density);
    } catch {
      // Storage unavailable (private mode, blocked cookies): density simply
      // applies for this session only.
    }
  }, [density]);
  const [inTeams, setInTeams] = useState(false);
  // Persist ONLY manual theme picks (audit UI-1 follow-up): the media-seeded
  // initial value and Teams-host sync must not overwrite the stored choice
  // (inTeams starts false even in Teams, so an effect keyed on themeMode
  // alone would persist the seed on first mount).
  const themeManuallySetRef = useRef(false);
  const handleManualThemeChange = useCallback((mode: TeamsThemeMode) => {
    themeManuallySetRef.current = true;
    setThemeMode(mode);
  }, []);
  useEffect(() => {
    if (inTeams || !themeManuallySetRef.current) return;
    try {
      window.localStorage.setItem("hermes365-theme", themeMode);
    } catch {
      // Storage unavailable: theme applies for this session only.
    }
  }, [themeMode, inTeams]);
  const [channelId, setChannelId] = useState<string | null>(null);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [activeView, setActiveViewState] = useState<ActiveView>(resolveInitialView);
  const [tabMode, setTabMode] = useState<ActiveView | null>(resolveTabMode);
  const [selectedAgentSlug, setSelectedAgentSlug] = useState<string>("chief-of-staff");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const paletteInvokerRef = useRef<Element | null>(null);
  const [paletteEverOpened, setPaletteEverOpened] = useState(false);
  useEffect(() => {
    if (paletteOpen) setPaletteEverOpened(true);
  }, [paletteOpen]);
  // Recent palette commands (command-palette style): ids only, most-recent-first,
  // capped at 5, persisted as a JSON string[] in localStorage. Read lazily
  // in the initializer so the shell does not touch storage on every render.
  const [recentIds, setRecentIds] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem("hermes365-palette-recents");
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const seen = new Set<string>();
      const ids: string[] = [];
      for (const value of parsed) {
        if (typeof value === "string" && value.length > 0 && !seen.has(value)) {
          seen.add(value);
          ids.push(value);
          if (ids.length >= 5) break;
        }
      }
      return ids;
    } catch {
      return [];
    }
  });
  const recordRecent = useCallback((id: string) => {
    setRecentIds((prev) => {
      const next = [id, ...prev.filter((existing) => existing !== id)].slice(0, 5);
      try {
        window.localStorage.setItem("hermes365-palette-recents", JSON.stringify(next));
      } catch {
        // Storage unavailable (private mode, blocked cookies): recents
        // simply apply for this session only.
      }
      return next;
    });
  }, []);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const prevApprovalsRef = useRef<number | null>(null);
  const prevStreamStateRef = useRef<"connected" | "reconnecting" | null>(null);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [systemPaused, setSystemPaused] = useState(false);
  const [systemActionError, setSystemActionError] = useState<string | null>(null);
  const [modelPickerAgent, setModelPickerAgent] = useState<AgentProfile | null>(null);
  const [pendingDraft, setPendingDraft] = useState<string | null>(null);

  const [health, setHealth] = useState<HealthDetailed | null>(null);
  // Ref mirror for refreshData's owner gate (state may lag the in-flight fetch).
  const healthRef = useRef<HealthDetailed | null>(null);
  const [agents, setAgents] = useState<AgentProfile[]>([]);
  const [projects, setProjects] = useState<ProjectContext[]>([]);
  // Shared project selection: Projects, Kanban, and Knowledge pages all act
  // on the same project (null = fall back to the first project per view).
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventDto[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [dataError, setDataError] = useState<{ message: string; status?: number } | null>(null);
  // True once the first workspace batch has settled (success OR failure), so
  // views can distinguish "still loading" from an empty result.
  const [initialLoaded, setInitialLoaded] = useState(false);
  const mainRef = useRef<HTMLElement | null>(null);
  const { dispatchToast } = useToastController("hermes365-toaster");
  const notifyToast = useCallback(
    (title: string, intent: "success" | "error", body?: string) => {
      dispatchToast(
        <Toast>
          <ToastTitle>{title}</ToastTitle>
          {body ? <ToastBody>{body}</ToastBody> : null}
        </Toast>,
        { intent, timeout: 5000 },
      );
    },
    [dispatchToast],
  );

  const authClient = useMemo(() => new HermesAuthClient(), []);
  const api = useMemo(
    () =>
      new Hermes365ApiClient(
        () => authClient.acquireAccessToken(),
        "",
        (scopes) => authClient.acquireGraphToken(scopes),
      ),
    [authClient],
  );

  const setActiveView = useCallback((view: ActiveView) => {
    setActiveViewState(view);
    // Leaving the tab's own view via palette/rail/link restores the full
    // Workspace chrome (rail returns) so the user is never trapped.
    setTabMode((prev) => (prev && view !== prev ? null : prev));
    if (typeof window !== "undefined" && window.location.hash !== `#${view}`) {
      window.history.pushState(null, "", `#${view}`);
    }
  }, []);

  // Fluent Tabster aria-hides the background while a modal is open but
  // leaves it focusable programmatically; native inert on #root (dialogs
  // portal outside it) closes that hole for AT/keyboard users.
  useEffect(() => {
    const rootEl = document.getElementById("root");
    if (!rootEl) return;
    let suppressInertUntil = 0;
    const sync = () => {
      if (Date.now() < suppressInertUntil) return;
      rootEl.inert = document.querySelectorAll('[role="dialog"]').length > 0;
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true });
    // Clear inert BEFORE React close handlers run (capture phase): palette
    // restores focus synchronously on close, which inert would swallow.
    // The observer re-syncs on the next DOM mutation.
    const clearOnCloseGesture = (ev: Event) => {
      if (document.querySelector('[role="dialog"]')) {
        // Suppress re-adding inert for 1s: Fluent exit-animation mutations
        // would otherwise re-block the synchronous focus restore.
        suppressInertUntil = Date.now() + 1000;
        rootEl.inert = false;
      }
      void ev;
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") clearOnCloseGesture(ev);
    };
    const onPointerDown = (ev: PointerEvent) => {
      if ((ev.target as Element | null)?.closest?.('[role="dialog"]')) clearOnCloseGesture(ev);
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      observer.disconnect();
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      rootEl.inert = false;
    };
  }, []);

  useEffect(() => {
    const onHashOrPop = () => {
      const hash = window.location.hash.replace(/^#/, "") as ActiveView;
      if (VALID_VIEWS.includes(hash)) {
        setActiveViewState(hash);
        setTabMode((prev) => (prev && hash !== prev ? null : prev));
      }
    };
    window.addEventListener("popstate", onHashOrPop);
    window.addEventListener("hashchange", onHashOrPop);
    return () => {
      window.removeEventListener("popstate", onHashOrPop);
      window.removeEventListener("hashchange", onHashOrPop);
    };
  }, []);

  // Per-target sequence guards: overlapping refreshes (mount vs SSE debounce
  // vs manual) must not let a slower earlier response overwrite a fresher
  // one — and disjoint partial refreshes must not invalidate each other.
  const refreshGenRef = useRef<Record<RefreshTarget, number>>({
    health: 0,
    agents: 0,
    projects: 0,
    approvals: 0,
    audit: 0,
  });
  const pauseInFlightRef = useRef(false);

  const refreshData = useCallback(
    async (targets?: ReadonlySet<RefreshTarget>) => {
      // Audit is owner-only server-side: once health has told us the role,
      // non-owners skip the audit target entirely instead of failing every
      // refresh with a 403 (which also poisoned the shell error banner).
      const knownNonOwner =
        healthRef.current?.principal?.role !== undefined && healthRef.current.principal.role !== "owner";
      const wanted: RefreshTarget[] = (
        targets ? [...targets] : (["health", "agents", "projects", "approvals", "audit"] as RefreshTarget[])
      ).filter((t) => !(t === "audit" && knownNonOwner));
      const gens = new Map<RefreshTarget, number>();
      for (const t of wanted) gens.set(t, ++refreshGenRef.current[t]);
      const current = (t: RefreshTarget) => refreshGenRef.current[t] === gens.get(t);
      try {
        const jobs: Array<{ target: RefreshTarget; promise: Promise<unknown> }> = [];
        if (wanted.includes("health"))
          jobs.push({
            target: "health",
            promise: api.getHealth().then((h) => {
              if (current("health")) {
                healthRef.current = h;
                setHealth(h);
              }
            }),
          });
        if (wanted.includes("agents"))
          jobs.push({
            target: "agents",
            promise: api.listAgents().then((a) => {
              if (current("agents")) setAgents(a);
            }),
          });
        if (wanted.includes("projects"))
          jobs.push({
            target: "projects",
            promise: api.listProjects().then((pr) => {
              if (current("projects")) setProjects(pr);
            }),
          });
        if (wanted.includes("approvals"))
          jobs.push({
            target: "approvals",
            promise: api.listApprovals().then((ap) => {
              if (current("approvals")) setApprovals(ap);
            }),
          });
        if (wanted.includes("audit"))
          jobs.push({
            target: "audit",
            promise: api.listAuditEventsPage({ limit: 100 }).then((page) => {
              if (current("audit")) {
                setAuditEvents(page.events);
                setAuditTotal(page.total);
              }
            }),
          });
        // Per-target settle: one failing target (e.g. audit 403 before the
        // role is known) must not discard the others' successes or surface
        // a shell-wide error banner for a non-core target.
        const results = await Promise.allSettled(jobs.map((j) => j.promise));
        const coreFailure = results.find((r, i) => r.status === "rejected" && jobs[i]?.target !== "audit");
        if (coreFailure?.status === "rejected") {
          if (!wanted.some(current)) return;
          const err = coreFailure.reason;
          setDataError({
            message: err instanceof Error ? err.message : "Could not load workspace data.",
            status: err instanceof ApiError ? err.status : undefined,
          });
        } else if (wanted.some(current)) {
          setDataError(null);
        }
      } finally {
        // Only a full refresh completes initial load; partial SSE refreshes
        // must not flip the shell out of its loading state early.
        if (!targets) setInitialLoaded(true);
      }
    },
    [api],
  );

  useEffect(() => {
    void (async () => {
      const host = await initializeTeamsHost(setThemeMode);
      setInTeams(host.inTeams);
      setChannelId(host.channelId);
      setTeamId(host.teamId);
      setThemeMode(host.themeMode);
      // Record host context only; full MSAL init is deferred to the first
      // token acquisition (Teams SSO needs no MSAL; see teams-auth.ts).
      authClient.setInTeams(host.inTeams);
      await refreshData();
      if (host.channelId && !window.location.pathname.includes("channel-config")) {
        const bound = await api.getProjectByChannel(host.channelId);
        if (bound) setActiveView("projects");
      }
    })();
  }, [api, authClient, refreshData, setActiveView]);

  const viewFocusMountedRef = useRef(false);
  useEffect(() => {
    document.title = `${VIEW_TITLES[activeView]} · Hermes 365`;
    if (!viewFocusMountedRef.current) {
      viewFocusMountedRef.current = true;
      return;
    }
    mainRef.current?.focus({ preventScroll: true });
  }, [activeView]);

  const [isNarrow, setIsNarrow] = useState(false);
  const [isVeryNarrow, setIsVeryNarrow] = useState(false);
  // ≤640px: rail restyles to a bottom tab bar (see styles.rail media query);
  // labels must stay visible there even though the ≤900px rule collapsed
  // the rail to icons (touch users cannot hover for tooltips).
  const [isMobileBar, setIsMobileBar] = useState(false);
  // Collapse the rail and compact the topbar automatically on narrow Teams
  // panes / mobile widths (below 900px the expanded rail + title + search
  // cannot coexist without clipping).
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 900px)");
    const mqVery = window.matchMedia("(max-width: 560px)");
    const mqMobile = window.matchMedia("(max-width: 640px)");
    const apply = () => {
      setRailCollapsed(mq.matches);
      setIsNarrow(mq.matches);
      setIsVeryNarrow(mqVery.matches);
      setIsMobileBar(mqMobile.matches);
    };
    apply();
    mq.addEventListener?.("change", apply);
    mqVery.addEventListener?.("change", apply);
    mqMobile.addEventListener?.("change", apply);
    return () => {
      mq.removeEventListener?.("change", apply);
      mqVery.removeEventListener?.("change", apply);
      mqMobile.removeEventListener?.("change", apply);
    };
  }, []);

  // Auto-retry initial connection every 4s if health is not yet loaded
  useEffect(() => {
    if (health) return;
    const timer = window.setInterval(() => {
      void refreshData();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [health, refreshData]);

  const [streamState, setStreamState] = useState<"connected" | "reconnecting">("reconnecting");
  const refreshTimerRef = useRef<number | undefined>(undefined);
  const refreshTargetsRef = useRef<Set<RefreshTarget>>(new Set());
  useEffect(() => {
    const controller = new AbortController();
    void api
      .subscribeSystemEvents(
        (type) => {
          // Teams activity-feed pings are server-side now (ActivityFire on
          // approval.created broadcast); the client only refreshes data.
          // Event-scoped: accumulate the union of targets across the debounce
          // window so a burst of mixed events still refreshes everything
          // any of them touched — and nothing else.
          if (type === "connected") return;
          for (const t of refreshTargetsForEvent(type)) refreshTargetsRef.current.add(t);
          window.clearTimeout(refreshTimerRef.current);
          refreshTimerRef.current = window.setTimeout(() => {
            const targets = refreshTargetsRef.current;
            refreshTargetsRef.current = new Set();
            void refreshData(targets.size > 0 ? targets : undefined);
          }, 400);
        },
        controller.signal,
        (state) => setStreamState(state),
      )
      .catch(() => undefined);
    return () => {
      controller.abort();
      window.clearTimeout(refreshTimerRef.current);
      refreshTargetsRef.current = new Set();
    };
  }, [api, refreshData]);

  useEffect(() => {
    if (prevApprovalsRef.current === null) {
      prevApprovalsRef.current = approvals.length;
      return;
    }
    if (prevApprovalsRef.current !== approvals.length) {
      prevApprovalsRef.current = approvals.length;
      setLiveAnnouncement(
        approvals.length === 0
          ? "No approvals waiting. All clear."
          : approvals.length === 1
            ? "1 approval waiting for your word."
            : `${approvals.length} approvals waiting for your word.`,
      );
    }
  }, [approvals.length]);

  useEffect(() => {
    if (prevStreamStateRef.current === null) {
      prevStreamStateRef.current = streamState;
      return;
    }
    if (prevStreamStateRef.current !== streamState) {
      prevStreamStateRef.current = streamState;
      setLiveAnnouncement(streamState === "reconnecting" ? "Live updates reconnecting." : "Live updates connected.");
    }
  }, [streamState]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!paletteOpen) paletteInvokerRef.current = document.activeElement;
        setPaletteOpen((open) => !open);
        return;
      }
      // "?" (Shift+/) opens the shortcuts dialog, but never hijack it
      // while the user is typing, and never stack it over another dialog.
      if (e.key !== "?" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (paletteOpen || modelPickerAgent || shortcutsOpen) return;
      const target = e.target as HTMLElement | null;
      const tagName = target?.tagName;
      if (tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT" || target?.isContentEditable) {
        return;
      }
      e.preventDefault();
      setShortcutsOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [paletteOpen, modelPickerAgent, shortcutsOpen]);

  const openAgent = useCallback(
    (slug: string) => {
      setSelectedAgentSlug(slug);
      setActiveView("conversation");
    },
    [setActiveView],
  );

  const handleUseSkillInChat = useCallback(
    (skillSlug: string) => {
      setPendingDraft(`/${skillSlug} `);
      setActiveView("chief");
    },
    [setActiveView],
  );

  const handleQuickPromptChief = useCallback(
    (promptText: string) => {
      setPendingDraft(promptText);
      setActiveView("chief");
    },
    [setActiveView],
  );

  const togglePause = useCallback(async () => {
    // In-flight guard: rapid clicks must not both compute from the same
    // stale systemPaused closure and double-post the same intent.
    if (pauseInFlightRef.current) return;
    pauseInFlightRef.current = true;
    const nextAction = systemPaused ? "resume" : "pause";
    try {
      await api.pauseOrResumeSystem(nextAction);
      setSystemPaused(!systemPaused);
      setSystemActionError(null);
      notifyToast(systemPaused ? "System resumed" : "System paused", "success");
    } catch (err) {
      setSystemActionError(
        err instanceof Error
          ? `Could not ${nextAction} the system: ${err.message}`
          : `Could not ${nextAction} the system.`,
      );
    } finally {
      pauseInFlightRef.current = false;
    }
  }, [api, systemPaused, notifyToast]);

  const commandItems = useMemo<CommandItem[]>(() => {
    const nav: CommandItem[] = [
      { id: "nav-home", label: "Home", group: "Views", onSelect: () => setActiveView("home") },
      { id: "nav-chief", label: "Chief of Staff", group: "Views", onSelect: () => setActiveView("chief") },
      { id: "nav-projects", label: "Projects", group: "Views", onSelect: () => setActiveView("projects") },
      { id: "nav-kanban", label: "Kanban", group: "Views", onSelect: () => setActiveView("kanban") },
      { id: "nav-agents", label: "Agent Directory", group: "Views", onSelect: () => setActiveView("agents") },
      {
        id: "nav-capabilities",
        label: "Capabilities (Skills & Toolsets)",
        group: "Views",
        onSelect: () => setActiveView("capabilities"),
      },
      { id: "nav-approvals", label: "Approvals", group: "Views", onSelect: () => setActiveView("approvals") },
      {
        id: "nav-knowledge",
        label: "Knowledge & Decisions",
        group: "Views",
        onSelect: () => setActiveView("knowledge"),
      },
      {
        id: "nav-automations",
        label: "Automations & Jobs",
        group: "Views",
        onSelect: () => setActiveView("automations"),
      },
      {
        id: "nav-notifications",
        label: "Notifications",
        group: "Views",
        onSelect: () => setActiveView("notifications"),
      },
      { id: "nav-diag", label: "Settings & Diagnostics", group: "Views", onSelect: () => setActiveView("diagnostics") },
    ];
    const agentItems: CommandItem[] = agents.map((a) => ({
      id: `agent-${a.slug}`,
      label: a.displayName,
      subtitle: a.sectionName ?? a.slug,
      group: "Agents",
      keywords: [a.slug, a.description, ...a.skills],
      onSelect: () => openAgent(a.slug),
    }));
    const projectItems: CommandItem[] = projects.map((p) => ({
      id: `project-${p.id}`,
      label: p.name,
      subtitle: p.slug,
      group: "Projects",
      keywords: [p.slug, p.description ?? ""],
      onSelect: () => {
        setSelectedProjectId(p.id);
        setActiveView("projects");
      },
    }));
    const actionItems: CommandItem[] = [
      { id: "action-chief", label: "Ask Chief of Staff", group: "Actions", onSelect: () => setActiveView("chief") },
      { id: "action-new-project", label: "New Project", group: "Actions", onSelect: () => setActiveView("projects") },
      {
        id: "action-pause",
        label: systemPaused ? "Resume All Agents" : "Pause All Agents",
        group: "Actions",
        onSelect: () => void togglePause(),
      },
    ];
    return [...nav, ...projectItems, ...actionItems, ...agentItems];
  }, [agents, projects, openAgent, setActiveView, systemPaused, togglePause]);

  // Resolve stored ids against the CURRENT commandItems each render so
  // recents always carry fresh closures/labels; unknown ids are dropped.
  const recentItems = useMemo<CommandItem[]>(() => {
    if (recentIds.length === 0) return [];
    const byId = new Map(commandItems.map((item) => [item.id, item]));
    const resolved: CommandItem[] = [];
    for (const id of recentIds) {
      const item = byId.get(id);
      if (item) resolved.push(item);
    }
    return resolved;
  }, [commandItems, recentIds]);

  const chiefAgent = useMemo<AgentProfile>(
    () =>
      agents.find((a) => a.isChiefOfStaff) ??
      agents[0] ?? {
        slug: "chief-of-staff",
        displayName: "Chief of Staff",
        description: "Primary organizational coordinator",
        sectionId: null,
        sectionName: "Personal Operations",
        model: null,
        provider: null,
        skills: [],
        status: "idle",
        isChiefOfStaff: true,
        activeRunCount: 0,
      },
    [agents],
  );

  const selectedAgent = useMemo(
    () => agents.find((a) => a.slug === selectedAgentSlug) ?? chiefAgent,
    [agents, selectedAgentSlug, chiefAgent],
  );

  // Teams card deep links: /app/approvals/<id>
  // biome-ignore lint/correctness/useExhaustiveDependencies: activeView is an intentional recompute trigger so a Home approval row that pushes /approvals/<id> before navigating resolves as a deep link; the path is read imperatively
  const approvalLinkId = useMemo(() => {
    if (typeof window === "undefined") return null;
    const match = window.location.pathname.match(/\/approvals\/([^/?#]+)/);
    return match?.[1] ? safeDecodeURIComponent(match[1]) : null;
  }, [activeView]);

  // Teams card deep links: /app/runs/<id>?profile=<slug>
  const runLink = useMemo(() => {
    if (typeof window === "undefined") return { runId: null, profile: null };
    const match = window.location.pathname.match(/\/runs\/([^/?#]+)/);
    const params = new URLSearchParams(window.location.search);
    return {
      runId: match?.[1] ? safeDecodeURIComponent(match[1]) : null,
      profile: params.get("profile"),
    };
  }, []);

  const primaryNav: NavDef[] = [
    { id: "home", label: "Home", icon: <HomeRegular />, activeIcon: <HomeFilled /> },
    { id: "chief", label: "Chief of Staff", icon: <ChatRegular />, activeIcon: <ChatFilled /> },
    {
      id: "projects",
      label: "Projects",
      icon: <FolderRegular />,
      activeIcon: <FolderFilled />,
      count: projects.length,
    },
    {
      id: "kanban",
      label: "Kanban",
      icon: <TaskListSquareLtrRegular />,
      activeIcon: <TaskListSquareLtrRegular />,
    },
  ];

  const orgNav: NavDef[] = [
    {
      id: "agents",
      label: "Agents",
      icon: <PeopleTeamRegular />,
      activeIcon: <PeopleTeamFilled />,
      count: agents.length,
    },
    { id: "capabilities", label: "Capabilities", icon: <AppsRegular />, activeIcon: <AppsFilled /> },
    {
      id: "approvals",
      label: "Approvals",
      icon: <ShieldCheckmarkRegular />,
      activeIcon: <ShieldCheckmarkFilled />,
      dangerBadge: approvals.length,
    },
    { id: "knowledge", label: "Knowledge", icon: <BookOpenRegular />, activeIcon: <BookOpenFilled /> },
  ];

  const opsNav: NavDef[] = [
    { id: "automations", label: "Automations", icon: <ClockRegular />, activeIcon: <ClockFilled /> },
    { id: "notifications", label: "Notifications", icon: <AlertRegular />, activeIcon: <AlertFilled /> },
    { id: "diagnostics", label: "Diagnostics", icon: <SettingsRegular />, activeIcon: <SettingsFilled /> },
  ];

  const runningAgentCount = agents.filter((a) => a.activeRunCount > 0).length;
  const waitingApprovalCount = approvals.length;

  // Bottom-bar mode (≤640px) always shows labels + badges (no tooltips).
  const navCollapsed = railCollapsed && !isMobileBar;

  const renderNavItem = (item: NavDef) => {
    const isActive = activeView === item.id;
    // Collapsed rail hides count/badge visuals; carry them in the accessible
    // name (and tooltip) so pending counts stay announcement-complete.
    const collapsedLabel =
      item.dangerBadge !== undefined && item.dangerBadge > 0
        ? `${item.label}, ${item.dangerBadge} waiting`
        : item.count !== undefined && item.count > 0
          ? `${item.label}, ${item.count}`
          : item.label;
    const button = (
      <button
        key={item.id}
        type="button"
        aria-current={isActive ? "page" : undefined}
        aria-label={navCollapsed ? collapsedLabel : undefined}
        className={mergeClasses(
          styles.navItem,
          navCollapsed && styles.navItemCollapsed,
          isActive && styles.navItemActive,
        )}
        onClick={() => setActiveView(item.id)}
      >
        <span className={mergeClasses(styles.navIcon, isActive && styles.navIconActive)} aria-hidden="true">
          {isActive ? item.activeIcon : item.icon}
        </span>
        {navCollapsed && item.dangerBadge !== undefined && item.dangerBadge > 0 && (
          <span className={styles.navCollapsedBadge} aria-hidden="true">
            {item.dangerBadge}
          </span>
        )}
        {!navCollapsed && <span className={styles.navLabel}>{item.label}</span>}
        {!navCollapsed && item.dangerBadge !== undefined && item.dangerBadge > 0 && (
          <Badge appearance="filled" color="danger" size="small">
            {item.dangerBadge}
          </Badge>
        )}
        {!navCollapsed && item.count !== undefined && item.count > 0 && (
          <span className={mergeClasses(styles.navCount, isActive && styles.navCountActive)}>{item.count}</span>
        )}
      </button>
    );

    return navCollapsed ? (
      <Tooltip key={item.id} content={collapsedLabel} relationship="label" positioning="after">
        {button}
      </Tooltip>
    ) : (
      button
    );
  };

  return (
    <HermesThemeProvider themeMode={themeMode}>
      <div className={styles.shell}>
        <a href="#main-content" className={styles.skipLink}>
          Skip to main content
        </a>
        <div className={styles.visuallyHidden} aria-live="polite" aria-atomic="true">
          {liveAnnouncement}
        </div>
        {!tabMode && (
          <nav
            className={mergeClasses(styles.rail, navCollapsed && styles.railCollapsed)}
            aria-label="Primary navigation"
          >
            <div className={mergeClasses(styles.brandRow, styles.mobileHidden)}>
              {!navCollapsed && (
                <div className={styles.brandMark}>
                  <span className={styles.brandBadge} aria-hidden="true">
                    h
                  </span>
                  <Text weight="semibold" size={300}>
                    Hermes <em className={styles.brandSerif}>365</em>
                  </Text>
                </div>
              )}
              <Tooltip content={navCollapsed ? "Expand navigation" : "Collapse navigation"} relationship="label">
                <Button
                  size="small"
                  appearance="subtle"
                  icon={navCollapsed ? <PanelLeftExpandRegular /> : <PanelLeftContractRegular />}
                  aria-label={navCollapsed ? "Expand navigation" : "Collapse navigation"}
                  style={{ minWidth: "40px", minHeight: "40px" }}
                  onClick={() => setRailCollapsed((c) => !c)}
                />
              </Tooltip>
            </div>

            {!navCollapsed && (
              <div className={mergeClasses(styles.navEyebrow, styles.mobileHidden)} aria-hidden="true">
                Workspace
              </div>
            )}
            <div className={styles.navGroup}>{primaryNav.map(renderNavItem)}</div>
            <hr className={mergeClasses(styles.navSep, styles.mobileHidden)} />
            {!navCollapsed && (
              <div className={mergeClasses(styles.navEyebrow, styles.mobileHidden)} aria-hidden="true">
                Organization
              </div>
            )}
            <div className={mergeClasses(styles.navGroup, styles.mobileHidden)}>{orgNav.map(renderNavItem)}</div>
            <hr className={mergeClasses(styles.navSep, styles.mobileHidden)} />
            {!navCollapsed && (
              <div className={mergeClasses(styles.navEyebrow, styles.mobileHidden)} aria-hidden="true">
                Operations
              </div>
            )}
            <div className={mergeClasses(styles.navGroup, styles.mobileHidden)}>{opsNav.map(renderNavItem)}</div>
            {/* ≤640px bottom bar extras: Approvals (danger badge) + More.
                All other views remain reachable via the palette (⌘K). */}
            <div className={styles.mobileRailExtras}>
              {orgNav.filter((i) => i.id === "approvals").map(renderNavItem)}
              <button
                type="button"
                className={styles.navItem}
                aria-haspopup="dialog"
                aria-label="More views — open search"
                onClick={(e) => {
                  paletteInvokerRef.current = e.currentTarget;
                  setPaletteOpen(true);
                }}
              >
                <span className={styles.navIcon} aria-hidden="true">
                  <MoreHorizontalRegular />
                </span>
                <span className={styles.navLabel}>More</span>
              </button>
            </div>

            {!navCollapsed && health && (
              <div className={mergeClasses(styles.railFooter, styles.mobileHidden)}>
                <Caption1 style={{ color: tokens.colorNeutralForeground3, paddingLeft: "10px" }}>
                  Hermes{health.hermes.hermesVersion ? ` ${health.hermes.hermesVersion}` : ""} ·{" "}
                  {health.tunnel.connected ? "Connected through Teams" : "Working locally"}
                </Caption1>
                <Caption1 block style={{ color: tokens.colorNeutralForeground3, paddingLeft: "10px" }}>
                  <span
                    style={{
                      fontFamily: tokens.fontFamilyBase,
                      fontSize: "15px",
                      color: tokens.colorNeutralForeground1,
                    }}
                  >
                    {runningAgentCount}
                  </span>{" "}
                  running ·{" "}
                  <span
                    style={{
                      fontFamily: tokens.fontFamilyBase,
                      fontSize: "15px",
                      color: tokens.colorNeutralForeground1,
                    }}
                  >
                    {waitingApprovalCount}
                  </span>{" "}
                  waiting
                </Caption1>
              </div>
            )}
          </nav>
        )}

        <div className={styles.canvasFrame}>
          <div className={styles.canvasSurface}>
            <header className={styles.topBar}>
              <Text
                weight="semibold"
                size={300}
                title={activeView === "conversation" ? selectedAgent.displayName : VIEW_TITLES[activeView]}
                style={{
                  flexShrink: 1,
                  minWidth: 0,
                  letterSpacing: "-0.01em",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {!isNarrow && (activeView === "conversation" ? selectedAgent.displayName : VIEW_TITLES[activeView])}
              </Text>

              <button
                type="button"
                className={styles.searchTrigger}
                onClick={(e) => {
                  paletteInvokerRef.current = e.currentTarget;
                  setPaletteOpen(true);
                }}
                aria-label={isNarrow ? "Open command palette" : undefined}
                aria-haspopup="dialog"
                style={isNarrow ? { flex: "0 0 auto", padding: "0 10px", minWidth: "40px" } : undefined}
              >
                <SearchRegular aria-hidden="true" style={{ flexShrink: 0 }} />
                {!isNarrow && (
                  <>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      Search agents, projects, or views...
                    </span>
                    <span className={styles.kbd} style={{ flexShrink: 0 }}>
                      {/win/i.test(navigator.userAgent) ? "Ctrl K" : "⌘K"}
                    </span>
                  </>
                )}
              </button>

              <div className={styles.topActions}>
                {systemActionError && (
                  <Text
                    size={200}
                    role="alert"
                    title={systemActionError}
                    style={{
                      color: tokens.colorPaletteRedForeground1,
                      flexShrink: 1,
                      minWidth: 0,
                      maxWidth: "32vw",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {systemActionError}
                  </Text>
                )}
                <Button
                  appearance="subtle"
                  size="small"
                  icon={<KeyboardRegular />}
                  aria-label="Keyboard shortcuts"
                  aria-haspopup="dialog"
                  style={{ minHeight: "40px", minWidth: isNarrow ? "40px" : undefined }}
                  onClick={() => setShortcutsOpen(true)}
                >
                  {!isNarrow && "Shortcuts"}
                </Button>
                <Button
                  appearance={systemPaused ? "primary" : "subtle"}
                  size="small"
                  icon={systemPaused ? <PlayRegular /> : <PauseRegular />}
                  aria-label={systemPaused ? "Resume all agents" : "Pause all agents"}
                  style={{ minHeight: "40px", minWidth: isVeryNarrow ? "40px" : undefined }}
                  onClick={() => void togglePause()}
                >
                  {!isVeryNarrow && (systemPaused ? "Resume" : "Pause")}
                </Button>
                {streamState === "reconnecting" && health && !isNarrow && (
                  <Caption1 role="status" style={{ color: tokens.colorNeutralForeground3 }}>
                    Live updates reconnecting…
                  </Caption1>
                )}
                {isVeryNarrow ? (
                  <>
                    <span className={styles.visuallyHidden}>Gateway </span>
                    <StatusPill
                      state={health ? health.status : "degraded"}
                      label={health ? (health.hermes.gatewayReachable ? "Online" : "Offline") : "Connecting"}
                    />
                  </>
                ) : health ? (
                  <StatusPill
                    state={health.status}
                    label={health.hermes.gatewayReachable ? "Gateway Online" : "Gateway Offline"}
                  />
                ) : (
                  <StatusPill state="degraded" label="Connecting" />
                )}
              </div>
            </header>

            <main className={styles.body} id="main-content" tabIndex={-1} ref={mainRef}>
              {dataError && (
                <div role="alert" className={styles.errorBanner}>
                  <Text size={300} weight="semibold">
                    We couldn&apos;t refresh your workspace.
                  </Text>
                  <Text size={300}>{dataError.message}</Text>
                  {authClient.authError && dataError.status !== 401 ? (
                    <Text size={300}>{authClient.authError}</Text>
                  ) : null}
                  {dataError.status === 401 && !inTeams && authClient.isConfigured && (
                    <Button
                      size="small"
                      appearance="primary"
                      style={{ minHeight: "40px" }}
                      onClick={() =>
                        void authClient.signIn().then((ok) => {
                          if (ok) void refreshData();
                        })
                      }
                    >
                      Sign in
                    </Button>
                  )}
                  <Button size="small" style={{ minHeight: "40px" }} onClick={() => void refreshData()}>
                    Retry
                  </Button>
                </div>
              )}
              {/* Compact density uses CSS zoom on this wrapper: it scales the
                  whole view uniformly, giving a denser layout without
                  restyling every view's Fluent paddings. Comfortable passes
                  no style at all, so the default rendering is unchanged. */}
              <div
                key={activeView}
                className={styles.viewTransition}
                style={density === "compact" ? ({ zoom: 0.88 } as React.CSSProperties) : undefined}
              >
                <ErrorBoundary key={activeView} label="this view">
                  <Suspense
                    fallback={
                      <div className={styles.loadingView}>
                        <Spinner label="Loading view…" />
                      </div>
                    }
                  >
                    {activeView === "home" && (
                      <HomeView
                        health={health}
                        agents={agents}
                        projects={projects}
                        approvals={approvals}
                        auditEvents={auditEvents}
                        api={api}
                        onOpenAgent={openAgent}
                        onQuickPromptChief={handleQuickPromptChief}
                        onNavigate={(v) => setActiveView(v)}
                      />
                    )}
                    {activeView === "chief" && (
                      <ConversationView
                        agent={chiefAgent}
                        api={api}
                        initialPromptDraft={pendingDraft}
                        onDraftConsumed={() => setPendingDraft(null)}
                        onApprovalsUpdated={() => void refreshData()}
                        onChangeModel={setModelPickerAgent}
                      />
                    )}
                    {activeView === "projects" && (
                      <ProjectsView
                        projects={projects}
                        agents={agents}
                        api={api}
                        onRefreshProjects={() => void refreshData()}
                        selectedProjectId={selectedProjectId}
                        onSelectProject={setSelectedProjectId}
                      />
                    )}
                    {activeView === "kanban" && (
                      <KanbanView
                        api={api}
                        projects={projects}
                        agents={agents}
                        onOpenProjects={() => setActiveView("projects")}
                        selectedProjectId={selectedProjectId}
                        onSelectProject={setSelectedProjectId}
                        canManageBoard={health?.principal ? health.principal.role === "owner" : false}
                        onProjectsChanged={() => void refreshData()}
                      />
                    )}
                    {activeView === "agents" && (
                      <AgentDirectoryView
                        agents={agents}
                        loading={!initialLoaded}
                        onOpenAgent={openAgent}
                        onChangeModel={setModelPickerAgent}
                        onSetChiefOfStaff={(slug) =>
                          void api
                            .setChiefOfStaff(slug)
                            .then(() => refreshData())
                            .catch((err: unknown) =>
                              notifyToast(
                                "Could not save Chief of Staff",
                                "error",
                                err instanceof Error ? err.message : undefined,
                              ),
                            )
                        }
                      />
                    )}
                    {activeView === "capabilities" && (
                      <CapabilitiesView
                        api={api}
                        agents={agents}
                        activeProfileSlug={selectedAgent.slug}
                        onUseSkillInChat={handleUseSkillInChat}
                      />
                    )}
                    {activeView === "conversation" && (
                      <ConversationView
                        agent={selectedAgent}
                        api={api}
                        initialPromptDraft={pendingDraft}
                        onDraftConsumed={() => setPendingDraft(null)}
                        onApprovalsUpdated={() => void refreshData()}
                        onChangeModel={setModelPickerAgent}
                      />
                    )}
                    {activeView === "approvals" && (
                      <ApprovalsView
                        approvals={approvals}
                        api={api}
                        onChanged={() => void refreshData()}
                        loading={!initialLoaded}
                        deepLinkApprovalId={approvalLinkId}
                      />
                    )}
                    {activeView === "knowledge" && (
                      <KnowledgeView
                        projects={projects}
                        api={api}
                        selectedProjectId={selectedProjectId}
                        onSelectProject={setSelectedProjectId}
                        canWriteM365={health?.principal ? health.principal.role === "owner" : false}
                        onConnectMicrosoft365={() =>
                          void authClient
                            .acquireGraphTokenInteractive([
                              ...GRAPH_SCOPES.sharePoint,
                              ...GRAPH_SCOPES.sharePointSites,
                              ...GRAPH_SCOPES.planner,
                              ...GRAPH_SCOPES.calendar,
                              ...GRAPH_SCOPES.outlook,
                            ])
                            .then((ok) => {
                              if (ok) void refreshData();
                            })
                        }
                        onConnectWorkIQ={() => void authClient.acquireWorkIQTokenInteractive()}
                      />
                    )}
                    {activeView === "automations" && <AutomationsView api={api} />}
                    {activeView === "notifications" && (
                      <NotificationsView
                        events={auditEvents}
                        auditTotal={auditTotal}
                        api={api}
                        loading={!initialLoaded}
                        restricted={health?.principal?.role !== "owner"}
                      />
                    )}
                    {activeView === "channel-config" && (
                      <ChannelConfigView
                        projects={projects}
                        channelId={channelId}
                        teamId={teamId}
                        api={api}
                        onSaved={() => void refreshData()}
                      />
                    )}
                    {activeView === "diagnostics" && (
                      <DiagnosticsView
                        health={health}
                        projects={projects}
                        inTeams={inTeams}
                        themeMode={themeMode}
                        api={api}
                        onThemeModeChange={handleManualThemeChange}
                        density={density}
                        onDensityChange={setDensity}
                        onRefresh={() => void refreshData()}
                      />
                    )}
                    {activeView === "runs" && (
                      <RunView
                        api={api}
                        runId={runLink.runId}
                        profileSlug={runLink.profile}
                        defaultProfileSlug={chiefAgent.slug}
                      />
                    )}
                  </Suspense>
                </ErrorBoundary>
              </div>
            </main>
          </div>
        </div>
      </div>
      <Toaster toasterId="hermes365-toaster" position="bottom-end" />

      {(paletteOpen || paletteEverOpened) && (
        <Suspense fallback={null}>
          <CommandPalette
            open={paletteOpen}
            onOpenChange={setPaletteOpen}
            items={commandItems}
            recents={recentItems}
            onItemExecuted={(id) => recordRecent(id)}
            invokerRef={paletteInvokerRef}
          />
        </Suspense>
      )}
      <Dialog
        open={shortcutsOpen}
        onOpenChange={(_event, data) => {
          if (!data.open) setShortcutsOpen(false);
        }}
      >
        <DialogSurface aria-labelledby="hermes-shortcuts-title" style={{ maxWidth: "480px", width: "92vw" }}>
          <DialogBody>
            <DialogTitle id="hermes-shortcuts-title">Keyboard shortcuts</DialogTitle>
            <DialogContent>
              <div className={styles.shortcutList}>
                {SHORTCUT_ROWS.map((row) => (
                  <div key={row.description} className={styles.shortcutRow}>
                    <Text size={300}>{row.description}</Text>
                    <span className={styles.shortcutKey}>{row.keys}</span>
                  </div>
                ))}
              </div>
            </DialogContent>
            <DialogActions>
              <Button appearance="primary" style={{ minHeight: "40px" }} onClick={() => setShortcutsOpen(false)}>
                Done
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
      {modelPickerAgent && (
        <Suspense fallback={<Spinner label="Loading model picker…" />}>
          <ModelPickerDialog
            agent={modelPickerAgent}
            api={api}
            onClose={() => setModelPickerAgent(null)}
            onSaved={() => void refreshData()}
          />
        </Suspense>
      )}
    </HermesThemeProvider>
  );
}

export default function App() {
  return <WorkspaceShell />;
}
