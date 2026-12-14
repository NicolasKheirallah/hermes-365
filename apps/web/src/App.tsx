import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Badge,
  Button,
  Caption1,
  makeStyles,
  mergeClasses,
  shorthands,
  Text,
  tokens,
  Tooltip,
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
} from "@fluentui/react-icons";
import type { AgentProfile, ApprovalRequest, HealthDetailed, ProjectContext } from "@hermes365/contracts";
import {
  CommandPalette,
  HermesThemeProvider,
  StatusPill,
  type CommandItem,
  type TeamsThemeMode,
} from "@hermes365/ui";
import { Hermes365ApiClient, type AuditEventDto } from "./api/client.js";
import { HermesAuthClient, initializeTeamsHost } from "./auth/teams-auth.js";
import { HomeView } from "./views/HomeView.js";
import { AgentDirectoryView } from "./views/AgentDirectoryView.js";
import { ConversationView } from "./views/ConversationView.js";
import { ApprovalsView } from "./views/ApprovalsView.js";
import { DiagnosticsView } from "./views/DiagnosticsView.js";
import { ProjectsView } from "./views/ProjectsView.js";
import { ChannelConfigView } from "./views/ChannelConfigView.js";
import { KnowledgeView } from "./views/KnowledgeView.js";
import { AutomationsView } from "./views/AutomationsView.js";
import { NotificationsView } from "./views/NotificationsView.js";
import { CapabilitiesView } from "./views/CapabilitiesView.js";
import { ModelPickerDialog } from "./components/ModelPickerDialog.js";

export type ActiveView =
  | "home"
  | "chief"
  | "projects"
  | "agents"
  | "capabilities"
  | "conversation"
  | "approvals"
  | "knowledge"
  | "automations"
  | "notifications"
  | "diagnostics"
  | "channel-config";

const VALID_VIEWS: readonly ActiveView[] = [
  "home",
  "chief",
  "projects",
  "agents",
  "capabilities",
  "conversation",
  "approvals",
  "knowledge",
  "automations",
  "notifications",
  "diagnostics",
  "channel-config",
];

function resolveInitialView(): ActiveView {
  if (typeof window === "undefined") return "home";
  const path = window.location.pathname;
  const hash = window.location.hash.replace(/^#/, "") as ActiveView;
  if (hash && VALID_VIEWS.includes(hash)) return hash;
  if (path.includes("channel-config")) return "channel-config";
  if (path.includes("chief-of-staff")) return "chief";
  if (path.includes("approvals")) return "approvals";
  return "home";
}

const VIEW_TITLES: Record<ActiveView, string> = {
  home: "Home",
  chief: "Chief of Staff",
  projects: "Projects",
  agents: "Agents",
  capabilities: "Capabilities",
  conversation: "Agent Conversation",
  approvals: "Approvals",
  knowledge: "Knowledge",
  automations: "Automations",
  notifications: "Notifications",
  diagnostics: "Settings & Diagnostics",
  "channel-config": "Channel Configuration",
};

const useStyles = makeStyles({
  shell: {
    display: "flex",
    height: "100vh",
    width: "100vw",
    backgroundColor: tokens.colorNeutralBackground3,
    color: tokens.colorNeutralForeground1,
    overflow: "hidden",
  },
  rail: {
    width: "236px",
    flexShrink: 0,
    backgroundColor: tokens.colorNeutralBackground3,
    display: "flex",
    flexDirection: "column",
    padding: "10px 8px 12px",
    gap: "2px",
    transitionProperty: "width",
    transitionDuration: "160ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    userSelect: "none",
  },
  railCollapsed: {
    width: "56px",
    alignItems: "center",
  },
  brandRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "4px 6px 10px",
    minHeight: "40px",
  },
  brandMark: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    minWidth: 0,
  },
  brandBadge: {
    width: "24px",
    height: "24px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorBrandBackground,
    color: tokens.colorNeutralForegroundOnBrand,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontWeight: tokens.fontWeightBold,
    fontSize: "12px",
    flexShrink: 0,
  },
  navGroup: {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    width: "100%",
    flexShrink: 0,
  },
  navSep: {
    height: "1px",
    flexShrink: 0,
    flexGrow: 0,
    backgroundColor: tokens.colorNeutralStroke2,
    margin: "8px 10px",
  },
  navItem: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    gap: "10px",
    width: "100%",
    height: "36px",
    padding: "0 10px",
    borderRadius: tokens.borderRadiusMedium,
    border: "none",
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground2,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightRegular,
    cursor: "pointer",
    textAlign: "left",
    transitionProperty: "background-color, color",
    transitionDuration: "120ms",
    ":hover": {
      backgroundColor: tokens.colorNeutralBackground1Hover,
      color: tokens.colorNeutralForeground1,
    },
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
    width: "40px",
  },
  navItemActive: {
    backgroundColor: tokens.colorNeutralBackground1Selected,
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
      backgroundColor: tokens.colorBrandForeground1,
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
    color: tokens.colorBrandForeground1,
  },
  navLabel: {
    flex: 1,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  navCount: {
    color: tokens.colorNeutralForeground3,
    fontVariantNumeric: "tabular-nums",
    fontSize: tokens.fontSizeBase200,
  },
  railFooter: {
    marginTop: "auto",
    paddingTop: "8px",
    width: "100%",
  },
  canvasFrame: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    minHeight: 0,
    paddingTop: "8px",
    paddingRight: "8px",
  },
  canvasSurface: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    minHeight: 0,
    backgroundColor: tokens.colorNeutralBackground1,
    borderTopLeftRadius: tokens.borderRadiusXLarge,
    borderTopRightRadius: tokens.borderRadiusXLarge,
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    borderLeft: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRight: `1px solid ${tokens.colorNeutralStroke2}`,
    boxShadow: tokens.shadow4,
    overflow: "hidden",
  },
  topBar: {
    height: "48px",
    flexShrink: 0,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "0 20px",
    gap: "12px",
    backgroundColor: tokens.colorNeutralBackground1,
  },
  searchTrigger: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    height: "32px",
    minWidth: "240px",
    maxWidth: "380px",
    flex: 1,
    padding: "0 12px",
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    backgroundColor: tokens.colorNeutralBackground2,
    color: tokens.colorNeutralForeground3,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase200,
    cursor: "pointer",
    textAlign: "left",
    transitionProperty: "border-color, background-color",
    transitionDuration: "120ms",
    ":hover": {
      backgroundColor: tokens.colorNeutralBackground1Hover,
      ...shorthands.borderColor(tokens.colorNeutralStroke1Hover),
      color: tokens.colorNeutralForeground2,
    },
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
    fontFamily: "SF Mono, Cascadia Code, ui-monospace, monospace",
    color: tokens.colorNeutralForeground3,
  },
  topActions: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    flexShrink: 0,
  },
  body: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    backgroundColor: tokens.colorNeutralBackground1,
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

function WorkspaceShell() {
  const styles = useStyles();
  const [themeMode, setThemeMode] = useState<TeamsThemeMode>("default");
  const [inTeams, setInTeams] = useState(false);
  const [channelId, setChannelId] = useState<string | null>(null);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [activeView, setActiveViewState] = useState<ActiveView>(resolveInitialView);
  const [selectedAgentSlug, setSelectedAgentSlug] = useState<string>("chief-of-staff");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [systemPaused, setSystemPaused] = useState(false);
  const [modelPickerAgent, setModelPickerAgent] = useState<AgentProfile | null>(null);
  const [pendingDraft, setPendingDraft] = useState<string | null>(null);

  const [health, setHealth] = useState<HealthDetailed | null>(null);
  const [agents, setAgents] = useState<AgentProfile[]>([]);
  const [projects, setProjects] = useState<ProjectContext[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventDto[]>([]);

  const authClient = useMemo(() => new HermesAuthClient(), []);
  const api = useMemo(
    () => new Hermes365ApiClient(() => authClient.acquireAccessToken()),
    [authClient]
  );

  const setActiveView = useCallback((view: ActiveView) => {
    setActiveViewState(view);
    if (typeof window !== "undefined" && window.location.hash !== `#${view}`) {
      window.history.pushState(null, "", `#${view}`);
    }
  }, []);

  useEffect(() => {
    const onHashOrPop = () => {
      const hash = window.location.hash.replace(/^#/, "") as ActiveView;
      if (VALID_VIEWS.includes(hash)) {
        setActiveViewState(hash);
      }
    };
    window.addEventListener("popstate", onHashOrPop);
    window.addEventListener("hashchange", onHashOrPop);
    return () => {
      window.removeEventListener("popstate", onHashOrPop);
      window.removeEventListener("hashchange", onHashOrPop);
    };
  }, []);

  const refreshData = useCallback(async () => {
    try {
      const [h, a, pr, ap, au] = await Promise.all([
        api.getHealth(),
        api.listAgents(),
        api.listProjects(),
        api.listApprovals(),
        api.listAuditEvents(),
      ]);
      setHealth(h);
      setAgents(a);
      setProjects(pr);
      setApprovals(ap);
      setAuditEvents(au);
    } catch {
      // Unauthenticated or local service not yet reachable
    }
  }, [api]);

  useEffect(() => {
    void (async () => {
      const host = await initializeTeamsHost(setThemeMode);
      setInTeams(host.inTeams);
      setChannelId(host.channelId);
      setTeamId(host.teamId);
      setThemeMode(host.themeMode);
      await authClient.init(host.inTeams);
      await refreshData();
      if (host.channelId && !window.location.pathname.includes("channel-config")) {
        const bound = await api.getProjectByChannel(host.channelId);
        if (bound) setActiveView("projects");
      }
    })();
  }, [api, authClient, refreshData, setActiveView]);

  // Auto-retry initial connection every 4s if health is not yet loaded
  useEffect(() => {
    if (health) return;
    const timer = window.setInterval(() => {
      void refreshData();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [health, refreshData]);

  useEffect(() => {
    const controller = new AbortController();
    void api
      .subscribeSystemEvents((type) => {
        if (type !== "connected") void refreshData();
      }, controller.signal)
      .catch(() => undefined);
    return () => controller.abort();
  }, [api, refreshData]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const openAgent = useCallback(
    (slug: string) => {
      setSelectedAgentSlug(slug);
      setActiveView("conversation");
    },
    [setActiveView]
  );

  const handleUseSkillInChat = useCallback(
    (skillSlug: string) => {
      setPendingDraft(`/${skillSlug} `);
      setActiveView("chief");
    },
    [setActiveView]
  );

  const handleQuickPromptChief = useCallback(
    (promptText: string) => {
      setPendingDraft(promptText);
      setActiveView("chief");
    },
    [setActiveView]
  );

  const togglePause = useCallback(async () => {
    const nextAction = systemPaused ? "resume" : "pause";
    await api.pauseOrResumeSystem(nextAction).catch(() => undefined);
    setSystemPaused(!systemPaused);
  }, [api, systemPaused]);

  const commandItems = useMemo<CommandItem[]>(() => {
    const nav: CommandItem[] = [
      { id: "nav-home", label: "Home", group: "Views", onSelect: () => setActiveView("home") },
      { id: "nav-chief", label: "Chief of Staff", group: "Views", onSelect: () => setActiveView("chief") },
      { id: "nav-projects", label: "Projects & Kanban", group: "Views", onSelect: () => setActiveView("projects") },
      { id: "nav-agents", label: "Agent Directory", group: "Views", onSelect: () => setActiveView("agents") },
      { id: "nav-capabilities", label: "Capabilities (Skills & Toolsets)", group: "Views", onSelect: () => setActiveView("capabilities") },
      { id: "nav-approvals", label: "Approvals", group: "Views", onSelect: () => setActiveView("approvals") },
      { id: "nav-knowledge", label: "Knowledge & Decisions", group: "Views", onSelect: () => setActiveView("knowledge") },
      { id: "nav-automations", label: "Automations & Jobs", group: "Views", onSelect: () => setActiveView("automations") },
      { id: "nav-notifications", label: "Notifications", group: "Views", onSelect: () => setActiveView("notifications") },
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
    return [...nav, ...agentItems];
  }, [agents, openAgent, setActiveView]);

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
    [agents]
  );

  const selectedAgent = useMemo(
    () => agents.find((a) => a.slug === selectedAgentSlug) ?? chiefAgent,
    [agents, selectedAgentSlug, chiefAgent]
  );

  const primaryNav: NavDef[] = [
    { id: "home", label: "Home", icon: <HomeRegular />, activeIcon: <HomeFilled /> },
    { id: "chief", label: "Chief of Staff", icon: <ChatRegular />, activeIcon: <ChatFilled /> },
    { id: "projects", label: "Projects", icon: <FolderRegular />, activeIcon: <FolderFilled />, count: projects.length },
  ];

  const orgNav: NavDef[] = [
    { id: "agents", label: "Agents", icon: <PeopleTeamRegular />, activeIcon: <PeopleTeamFilled />, count: agents.length },
    { id: "capabilities", label: "Capabilities", icon: <AppsRegular />, activeIcon: <AppsFilled /> },
    { id: "approvals", label: "Approvals", icon: <ShieldCheckmarkRegular />, activeIcon: <ShieldCheckmarkFilled />, dangerBadge: approvals.length },
    { id: "knowledge", label: "Knowledge", icon: <BookOpenRegular />, activeIcon: <BookOpenFilled /> },
  ];

  const opsNav: NavDef[] = [
    { id: "automations", label: "Automations", icon: <ClockRegular />, activeIcon: <ClockFilled /> },
    { id: "notifications", label: "Notifications", icon: <AlertRegular />, activeIcon: <AlertFilled /> },
    { id: "diagnostics", label: "Diagnostics", icon: <SettingsRegular />, activeIcon: <SettingsFilled /> },
  ];

  const renderNavItem = (item: NavDef) => {
    const isActive = activeView === item.id;
    const button = (
      <button
        key={item.id}
        type="button"
        aria-current={isActive ? "page" : undefined}
        aria-label={railCollapsed ? item.label : undefined}
        className={mergeClasses(
          styles.navItem,
          railCollapsed && styles.navItemCollapsed,
          isActive && styles.navItemActive
        )}
        onClick={() => setActiveView(item.id)}
      >
        <span className={mergeClasses(styles.navIcon, isActive && styles.navIconActive)} aria-hidden="true">
          {isActive ? item.activeIcon : item.icon}
        </span>
        {!railCollapsed && <span className={styles.navLabel}>{item.label}</span>}
        {!railCollapsed && item.dangerBadge !== undefined && item.dangerBadge > 0 && (
          <Badge appearance="filled" color="danger" size="small">
            {item.dangerBadge}
          </Badge>
        )}
        {!railCollapsed && item.count !== undefined && item.count > 0 && (
          <span className={styles.navCount}>{item.count}</span>
        )}
      </button>
    );

    return railCollapsed ? (
      <Tooltip key={item.id} content={item.label} relationship="label" positioning="after">
        {button}
      </Tooltip>
    ) : (
      button
    );
  };

  return (
    <HermesThemeProvider themeMode={themeMode}>
      <div className={styles.shell}>
        <nav
          className={mergeClasses(styles.rail, railCollapsed && styles.railCollapsed)}
          aria-label="Primary navigation"
        >
          <div className={styles.brandRow}>
            {!railCollapsed && (
              <div className={styles.brandMark}>
                <span className={styles.brandBadge} aria-hidden="true">H</span>
                <Text weight="semibold" size={300}>
                  Hermes 365
                </Text>
              </div>
            )}
            <Tooltip
              content={railCollapsed ? "Expand navigation" : "Collapse navigation"}
              relationship="label"
            >
              <Button
                size="small"
                appearance="subtle"
                icon={railCollapsed ? <PanelLeftExpandRegular /> : <PanelLeftContractRegular />}
                aria-label={railCollapsed ? "Expand navigation" : "Collapse navigation"}
                onClick={() => setRailCollapsed((c) => !c)}
              />
            </Tooltip>
          </div>

          <div className={styles.navGroup}>{primaryNav.map(renderNavItem)}</div>
          <div className={styles.navSep} role="separator" />
          <div className={styles.navGroup}>{orgNav.map(renderNavItem)}</div>
          <div className={styles.navSep} role="separator" />
          <div className={styles.navGroup}>{opsNav.map(renderNavItem)}</div>

          {!railCollapsed && health && (
            <div className={styles.railFooter}>
              <Caption1 style={{ color: tokens.colorNeutralForeground3, paddingLeft: "10px" }}>
                Hermes {health.hermes.hermesVersion ?? "local"} · {health.tunnel.connected ? "Connected" : "Local"}
              </Caption1>
            </div>
          )}
        </nav>

        <div className={styles.canvasFrame}>
          <div className={styles.canvasSurface}>
            <header className={styles.topBar}>
              <Text weight="semibold" size={300}>
                {activeView === "conversation" ? selectedAgent.displayName : VIEW_TITLES[activeView]}
              </Text>

              <button
                type="button"
                className={styles.searchTrigger}
                onClick={() => setPaletteOpen(true)}
                aria-label="Open command palette"
              >
                <SearchRegular aria-hidden="true" />
                <span>Search agents, projects, or views...</span>
                <span className={styles.kbd}>⌘K</span>
              </button>

              <div className={styles.topActions}>
                <Button
                  appearance={systemPaused ? "primary" : "subtle"}
                  size="small"
                  icon={systemPaused ? <PlayRegular /> : <PauseRegular />}
                  onClick={() => void togglePause()}
                >
                  {systemPaused ? "Resume" : "Pause"}
                </Button>
                {health ? (
                  <StatusPill
                    state={health.status}
                    label={health.hermes.gatewayReachable ? "Gateway Online" : "Gateway Offline"}
                  />
                ) : (
                  <StatusPill state="degraded" label="Connecting" />
                )}
              </div>
            </header>

            <main className={styles.body}>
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
                />
              )}
              {activeView === "agents" && (
                <AgentDirectoryView
                  agents={agents}
                  onOpenAgent={openAgent}
                  onChangeModel={setModelPickerAgent}
                  onSetChiefOfStaff={(slug) =>
                    void api.setChiefOfStaff(slug).then(() => refreshData()).catch(() => undefined)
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
                />
              )}
              {activeView === "knowledge" && (
                <KnowledgeView projects={projects} api={api} />
              )}
              {activeView === "automations" && (
                <AutomationsView api={api} />
              )}
              {activeView === "notifications" && (
                <NotificationsView events={auditEvents} />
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
                  inTeams={inTeams}
                  themeMode={themeMode}
                  api={api}
                  onThemeModeChange={setThemeMode}
                  onRefresh={() => void refreshData()}
                />
              )}
            </main>
          </div>
        </div>
      </div>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} items={commandItems} />
      <ModelPickerDialog
        agent={modelPickerAgent}
        api={api}
        onClose={() => setModelPickerAgent(null)}
        onSaved={() => void refreshData()}
      />
    </HermesThemeProvider>
  );
}

export default function App() {
  return <WorkspaceShell />;
}
