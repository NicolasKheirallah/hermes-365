import {
  Badge,
  Button,
  Caption1,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Divider,
  Dropdown,
  Input,
  makeStyles,
  Option,
  Spinner,
  Tab,
  TabList,
  Text,
  Textarea,
  tokens,
} from "@fluentui/react-components";
import {
  ArrowDownloadRegular,
  BranchRegular,
  DeleteRegular,
  DocumentRegular,
  PeopleTeamRegular,
  SettingsRegular,
} from "@fluentui/react-icons";
import type { AgentProfile, ProjectContext } from "@hermes365/contracts";
import { EmptyState, MarkdownContent, PageHeader } from "@hermes365/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { DiscussionResultDto, Hermes365ApiClient } from "../api/client.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "24px",
    // B8: fluid horizontal padding so the page never overflows a 375px pane;
    // only the Kanban columns scroll internally.
    padding: "24px clamp(16px, 4vw, 32px) 40px",
    maxWidth: "1160px",
    "@media (min-width: 1600px)": {
      maxWidth: "none",
    },
    width: "100%",
    boxSizing: "border-box",
    margin: "0 auto",
    fontVariantNumeric: "tabular-nums",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    flexWrap: "wrap",
    paddingBottom: "16px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  eyebrow: {
    color: tokens.colorBrandForeground1,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: "0.08em",
    fontSize: "11px",
    lineHeight: "16px",
    textTransform: "uppercase",
  },
  tabular: {
    fontVariantNumeric: "tabular-nums",
  },
  target44: {
    minHeight: "44px",
  },
  portfolioList: {
    display: "flex",
    flexDirection: "column",
    borderTop: `1px solid ${tokens.colorNeutralStroke1}`,
  },
  portfolioHead: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1.6fr) minmax(120px, 1fr) minmax(110px, 0.7fr) auto",
    gap: "16px",
    alignItems: "center",
    padding: "8px 12px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    "@media (max-width: 720px)": {
      display: "none",
    },
  },
  projectRow: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1.6fr) minmax(120px, 1fr) minmax(110px, 0.7fr) auto",
    gap: "16px",
    alignItems: "center",
    width: "100%",
    minHeight: "56px",
    boxSizing: "border-box",
    padding: "14px 12px",
    border: "none",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyBase,
    cursor: "pointer",
    textAlign: "left",
    transitionProperty: "transform, opacity",
    transitionDuration: "160ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)",
    "@media (prefers-reduced-motion: reduce)": { transitionProperty: "none" },
    ":hover": {
      boxShadow: `inset 2px 0 0 0 ${tokens.colorBrandStroke1}`,
    },
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "-2px",
    },
    "@media (max-width: 720px)": {
      gridTemplateColumns: "minmax(0, 1fr) auto",
    },
  },
  projectRowSelected: {
    // Outline-style selection (contrast-safe in HC where the Selected fill
    // token flips to cyan under white text); name carries semibold weight.
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: `inset 0 0 0 1px ${tokens.colorBrandStroke1}`,
  },
  projectNameCell: {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    minWidth: 0,
  },
  ellipsisText: {
    display: "block",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  metaCell: {
    minWidth: 0,
    "@media (max-width: 720px)": {
      display: "none",
    },
  },
  statusCell: {
    display: "flex",
    justifyContent: "flex-end",
  },
  selectedTitleWrap: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    minWidth: 0,
  },
  tabScroll: {
    overflowX: "auto",
    maxWidth: "100%",
    minWidth: 0,
    // Narrow panes: wrap tabs to two rows instead of clipping the last tab
    // mid-word behind the fade (measured at 375px).
    "@media (max-width: 560px)": {
      overflowX: "visible",
      "& [role='tablist']": { flexWrap: "wrap" },
      "& [data-tab-count]": { display: "none" },
    },
    // 36px target floor for small TabList tabs (measured 32px in a11y audit)
    "& [role='tab']": { minHeight: "36px" },
  },
  errorBanner: {
    padding: "12px 16px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteRedBackground1,
    border: `1px solid ${tokens.colorPaletteRedBorder1}`,
    color: tokens.colorPaletteRedForeground1,
    display: "flex",
    flexDirection: "column",
    gap: "8px",
  },
  noticeBanner: {
    padding: "10px 14px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground2,
  },
  fieldLabel: {
    display: "block",
    color: tokens.colorNeutralForeground2,
    fontWeight: tokens.fontWeightSemibold,
    marginBottom: "2px",
  },
  columns: {
    display: "flex",
    gap: "16px",
    overflowX: "auto",
    maxWidth: "100%",
    boxSizing: "border-box",
    scrollbarGutter: "stable",
    paddingBottom: "8px",
    alignItems: "flex-start",
  },
  col: {
    minWidth: "248px",
    maxWidth: "280px",
    flex: "0 0 256px",
    // Ultrawide: let the seven status columns stretch to fill the 1440px
    // page (equal 1fr tracks) instead of leaving dead space at the right.
    "@media (min-width: 1600px)": {
      flex: "1 1 0",
      minWidth: "0px",
      maxWidth: "none",
    },
    maxHeight: "62vh",
    overflowY: "auto",
    padding: "12px 4px",
    backgroundColor: "transparent",
    borderTop: `1px solid ${tokens.colorNeutralStroke1}`,
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    boxSizing: "border-box",
  },
  colHeader: {
    display: "flex",
    alignItems: "baseline",
    gap: "8px",
    padding: "0px 4px 8px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  colEmpty: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    padding: "12px 4px",
  },
  docRow: {
    padding: "12px 4px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground1,
    minWidth: 0,
    overflowWrap: "anywhere",
  },
  discussionDoc: {
    display: "flex",
    flexDirection: "column",
    maxWidth: "860px",
    width: "100%",
    boxSizing: "border-box",
  },
  synthesisBlock: {
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    padding: "16px 4px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke1}`,
  },
  diffPre: {
    marginTop: "8px",
    maxHeight: "320px",
    overflow: "auto",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    fontSize: "12px",
    lineHeight: tokens.lineHeightBase200,
    fontFamily: tokens.fontFamilyMonospace,
    padding: "12px",
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
  },
  taskRow: {
    padding: "8px 4px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: "transparent",
    color: tokens.colorNeutralForeground1,
    minWidth: 0,
    overflowWrap: "anywhere",
  },
  taskTitleButton: {
    border: "none",
    background: "transparent",
    color: "inherit",
    padding: "4px 2px",
    minHeight: "44px",
    display: "block",
    fontFamily: tokens.fontFamilyBase,
    textAlign: "left",
    cursor: "pointer",
    width: "100%",
    boxSizing: "border-box",
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "-2px",
      borderRadius: tokens.borderRadiusSmall,
    },
  },
  taskActionButton: {
    minHeight: "44px",
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
});

export interface ProjectsViewProps {
  projects: ProjectContext[];
  agents: AgentProfile[];
  api: Hermes365ApiClient;
  onRefreshProjects: () => void;
  /** Shared App-level selection (null = first project). */
  selectedProjectId: string | null;
  onSelectProject: (id: string | null) => void;
}

/** Splits a unified diff into per-file sections keyed by their b-side path. */
function splitDiffByFile(diff: string): Array<{ header: string; body: string }> {
  if (!diff.trim()) return [];
  return diff
    .split(/^diff --git /m)
    .filter((part) => part.trim().length > 0)
    .map((part) => {
      const nl = part.indexOf("\n");
      const firstLine = nl >= 0 ? part.slice(0, nl) : part;
      const match = firstLine.match(/\bb\/(\S+)$/) ?? firstLine.match(/\ba\/(\S+)$/);
      return { header: match?.[1] ?? firstLine, body: `diff --git ${part}` };
    });
}

export function ProjectsView({
  projects,
  agents,
  api,
  onRefreshProjects,
  selectedProjectId,
  onSelectProject,
}: ProjectsViewProps) {
  const styles = useStyles();
  const selectedId = selectedProjectId;
  const setSelectedId = onSelectProject;
  const [subTab, setSubTab] = useState<"discussion" | "worktrees" | "deliverables" | "settings">("discussion");
  const [worktrees, setWorktrees] = useState<Array<Record<string, unknown>>>([]);
  const [newWorktreeBranch, setNewWorktreeBranch] = useState("");
  const [worktreeDiffs, setWorktreeDiffs] = useState<Record<string, string>>({});
  // Structured per-worktree diff (stat/status/diff kept separate) for the
  // Deliverables tab's per-file view; the concatenated string cache above
  // still feeds the Worktrees tab toggles unchanged.
  const [worktreeDiffData, setWorktreeDiffData] = useState<
    Record<string, { stat: string; status: string; diff: string }>
  >({});
  const [deliverableFileOpen, setDeliverableFileOpen] = useState<Record<string, boolean>>({});
  const [verdictPosting, setVerdictPosting] = useState<string | null>(null);
  const [verdictMsg, setVerdictMsg] = useState<Record<string, string>>({});
  const [worktreeExpanded, setWorktreeExpanded] = useState<Record<string, boolean>>({});
  const [worktreeMsg, setWorktreeMsg] = useState<string | null>(null);
  const [worktreeMsgKind, setWorktreeMsgKind] = useState<"info" | "error">("error");
  const showWorktreeMsg = (text: string, kind: "info" | "error") => {
    setWorktreeMsgKind(kind);
    setWorktreeMsg(text);
  };
  const [savedDiscussions, setSavedDiscussions] = useState<
    Array<{
      id: string;
      topic: string;
      participants: string[];
      turns: Array<{ profileSlug: string; output: string }>;
      synthesis?: string;
      createdAt: string;
    }>
  >([]);
  const [spSites, setSpSites] = useState<Array<{ id: string; displayName: string; webUrl: string }>>([]);
  const [spSitesStatus, setSpSitesStatus] = useState<"idle" | "loading" | "loaded" | "failed">("idle");
  // In-flight guards: inputs clear only on success, so without these a
  // second click re-posts the identical mutation.
  const [worktreeCreating, setWorktreeCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardName, setWizardName] = useState("");
  const [wizardDescription, setWizardDescription] = useState("");
  const [wizardRepo, setWizardRepo] = useState("");
  const [wizardSharePoint, setWizardSharePoint] = useState("");
  const [wizardChief, setWizardChief] = useState("chief-of-staff");
  const [wizardHermes, setWizardHermes] = useState(false);
  const [wizardMsg, setWizardMsg] = useState<string | null>(null);
  const [restoreArchiveName, setRestoreArchiveName] = useState("");
  const [worktreePruneBusy, setWorktreePruneBusy] = useState(false);
  const [worktreePrunePreviewed, setWorktreePrunePreviewed] = useState(false);

  const [editGitRepo, setEditGitRepo] = useState("");
  const [editBoard, setEditBoard] = useState("");
  const [kanbanBoards, setKanbanBoards] = useState<Array<{ slug: string; name: string }>>([]);
  const selectedBoard = kanbanBoards.find((b) => b.slug === editBoard);
  const selectedBoardLabel = editBoard ? (selectedBoard ? `${selectedBoard.name} (${editBoard})` : editBoard) : "";
  const [editSharePointSite, setEditSharePointSite] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editPolicy, setEditPolicy] = useState<"strict" | "standard" | "high_autonomy">("standard");
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);
  const [confirmingDeleteProject, setConfirmingDeleteProject] = useState(false);

  const [discussionError, setDiscussionError] = useState<string | null>(null);
  const [topic, setTopic] = useState("");
  const [selectedAgents, setSelectedAgents] = useState<string[]>(agents.slice(0, 2).map((a) => a.slug));
  const [discussionTouched, setDiscussionTouched] = useState(false);
  const [participantQuery, setParticipantQuery] = useState("");
  const [projectQuery, setProjectQuery] = useState("");
  // Agents load async: preselect the first two once they arrive (only
  // until the user makes their own selection).
  useEffect(() => {
    if (!discussionTouched && agents.length > 0) {
      setSelectedAgents(agents.slice(0, 2).map((a) => a.slug));
    }
  }, [agents, discussionTouched]);
  const [discussing, setDiscussing] = useState(false);
  const discussionAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => discussionAbortRef.current?.abort(), []);
  const [liveTurns, setLiveTurns] = useState<DiscussionResultDto["turns"]>([]);
  const [postMsg, setPostMsg] = useState<string | null>(null);
  const [discussionResult, setDiscussionResult] = useState<DiscussionResultDto | null>(null);

  const selectedProject = projects.find((p) => p.id === selectedId) ?? projects[0] ?? null;

  // Mutation reloads capture the project at click time; if the user switches
  // projects while one is in flight, its result must not overwrite the newly
  // selected project's board/worktrees/discussions.
  const selectedProjectIdRef = useRef<string | null>(null);
  selectedProjectIdRef.current = selectedProject?.id ?? null;
  const applyForProject = (pid: string, apply: () => void) => {
    if (selectedProjectIdRef.current === pid) apply();
  };

  // A cleanup preview belongs to the project it was taken for; never carry
  // "Apply cleanup" (dryRun:false) across a project switch.
  const selectedProjectIdForPruneReset = selectedProject?.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally keyed by project id only — the effect resets preview state on switch and reads nothing else
  useEffect(() => {
    setWorktreePrunePreviewed(false);
    setRestoreArchiveName("");
  }, [selectedProjectIdForPruneReset]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally keyed by project id only, since the selectedProject object identity changes on every data refresh and must not retrigger loads or reset in-progress settings edits
  useEffect(() => {
    if (!selectedProject) return;
    // Cancellation guard: rapid project switches must not let a slower
    // earlier response overwrite the newly selected project's data.
    let cancelled = false;
    // Discussion state is per-project: abort any in-flight stream and clear
    // results so project A's synthesis can never be posted to project B's
    // bound Teams channel (handlePostDiscussion uses the current project).
    discussionAbortRef.current?.abort();
    discussionAbortRef.current = null;
    setLiveTurns([]);
    setDiscussionResult(null);
    setPostMsg(null);
    setDiscussionError(null);
    setEditGitRepo(selectedProject.gitRepoPath ?? "");
    setEditBoard(selectedProject.hermesKanbanBoard ?? "");
    setEditSharePointSite(selectedProject.sharepointSiteId ?? "");
    setEditDescription(selectedProject.description ?? "");
    setEditPolicy(selectedProject.approvalPolicy);
    setSettingsMsg(null);
    void api
      .listProjectWorktrees(selectedProject.id)
      .then((res) => {
        if (!cancelled) setWorktrees(res);
      })
      .catch((e) => {
        if (cancelled) return;
        setWorktrees([]);
        showWorktreeMsg(e instanceof Error ? e.message : "Could not load worktrees.", "error");
      });
    void api
      .listProjectDiscussions(selectedProject.id)
      .then((res) => {
        if (!cancelled) setSavedDiscussions(res);
      })
      .catch(() => {
        if (!cancelled) setSavedDiscussions([]);
      });
    void api
      .listKanbanBoards(selectedProject.id)
      .then((res) => {
        if (!cancelled) setKanbanBoards(res);
      })
      .catch(() => {
        if (!cancelled) setKanbanBoards([]);
      });
    return () => {
      cancelled = true;
    };
  }, [api, selectedProject?.id]);

  // Deliverables tab: lazily load each worktree's diff stat/diff on first
  // open so the tab can summarize changed files per worktree. Shares the
  // worktreeDiffs cache with the Worktrees tab toggles.
  // biome-ignore lint/correctness/useExhaustiveDependencies: worktreeDiffs is read as a cache check, intentionally not a trigger
  useEffect(() => {
    if (subTab !== "deliverables" || !selectedProject || worktrees.length === 0) return;
    let cancelled = false;
    for (const wt of worktrees) {
      const treePath = String(wt.path ?? wt.dir ?? "");
      if (!treePath || worktreeDiffs[treePath] !== undefined) continue;
      void api
        .getWorktreeDiff(selectedProject.id, treePath)
        .then((res) => {
          if (!cancelled) {
            setWorktreeDiffs((prev) =>
              prev[treePath] !== undefined ? prev : { ...prev, [treePath]: `${res.stat}\n${res.status}\n${res.diff}` },
            );
            setWorktreeDiffData((prev) =>
              prev[treePath] !== undefined
                ? prev
                : { ...prev, [treePath]: { stat: res.stat, status: res.status, diff: res.diff } },
            );
          }
        })
        .catch(() => {
          if (!cancelled) {
            setWorktreeDiffs((prev) => (prev[treePath] !== undefined ? prev : { ...prev, [treePath]: "" }));
            setWorktreeDiffData((prev) =>
              prev[treePath] !== undefined ? prev : { ...prev, [treePath]: { stat: "", status: "", diff: "" } },
            );
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [subTab, selectedProject?.id, worktrees, api]);

  const postVerdict = async (treePath: string, branchName: string, verdict: "approved" | "changes_requested") => {
    if (!selectedProject) return;
    setVerdictPosting(treePath);
    try {
      await api.postWorktreeVerdict(selectedProject.id, { branchName, verdict });
      setVerdictMsg((prev) => ({
        ...prev,
        [treePath]: verdict === "approved" ? "Approval posted to Teams." : "Change request posted to Teams.",
      }));
    } catch (e) {
      setVerdictMsg((prev) => ({
        ...prev,
        [treePath]: e instanceof Error ? e.message : "Could not post verdict.",
      }));
    } finally {
      setVerdictPosting(null);
    }
  };

  const loadSharePointSites = () => {
    setSpSitesStatus("loading");
    void api
      .listSharePointSites()
      .then((sites) => {
        setSpSites(sites);
        setSpSitesStatus("loaded");
      })
      .catch(() => setSpSitesStatus("failed"));
  };

  // SharePoint site picker shared by the wizard + settings forms: a Dropdown
  // once sites load, the manual ID Input always remains as fallback/paste path.
  const renderSharePointSiteField = (value: string, setValue: (v: string) => void, inputLabel: string): ReactNode => (
    <>
      {spSites.length > 0 && (
        <Dropdown
          aria-label="SharePoint site"
          value={spSites.find((s) => s.id === value)?.displayName ?? value}
          selectedOptions={value ? [value] : []}
          onOptionSelect={(_ev, data) => setValue(String(data.optionValue ?? ""))}
          placeholder="Choose a SharePoint site…"
          style={{ width: "100%", marginBottom: "8px" }}
        >
          {spSites.map((s) => (
            <Option key={s.id} value={s.id} text={s.displayName || s.webUrl || s.id}>
              {s.displayName || s.webUrl || s.id}
            </Option>
          ))}
        </Dropdown>
      )}
      <Input
        style={{ width: "100%", minHeight: "44px" }}
        aria-label={inputLabel}
        placeholder="Paste the SharePoint site ID, or leave empty"
        value={value}
        onChange={(_ev, d) => setValue(d.value)}
      />
      <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "6px", flexWrap: "wrap" }}>
        <Button
          size="small"
          appearance="subtle"
          className={styles.target44}
          style={{ minHeight: "44px" }}
          disabled={spSitesStatus === "loading"}
          onClick={() => loadSharePointSites()}
        >
          {spSitesStatus === "loading" ? "Loading sites…" : "Browse SharePoint sites"}
        </Button>
        {spSitesStatus === "failed" && (
          <Caption1 className={styles.subtle}>
            Couldn't load sites. Connect Microsoft 365 in Knowledge, or paste a site ID.
          </Caption1>
        )}
        {spSitesStatus === "loaded" && spSites.length === 0 && (
          <Caption1 className={styles.subtle}>No sites found for this account. Paste a site ID instead.</Caption1>
        )}
      </div>
    </>
  );

  const handleImport = async () => {
    setImporting(true);
    try {
      await api.importHermesProjects();
      onRefreshProjects();
    } finally {
      setImporting(false);
    }
  };

  const handlePostDiscussion = async (discussionId: string) => {
    if (!selectedProject) return;
    setPostMsg(null);
    try {
      await api.postDiscussionToChannel(selectedProject.id, discussionId);
      setPostMsg("Synthesis posted to the bound Teams channel.");
    } catch (e) {
      setPostMsg(e instanceof Error ? e.message : "Could not post to the Teams channel.");
    }
  };

  const handleRunDiscussion = async () => {
    if (!selectedProject || !topic.trim() || selectedAgents.length < 2) return;
    setDiscussing(true);
    setDiscussionError(null);
    setLiveTurns([]);
    setDiscussionResult(null);
    const controller = new AbortController();
    discussionAbortRef.current = controller;
    try {
      const res = await api.runProjectDiscussionStream(
        selectedProject.id,
        {
          topic: topic.trim(),
          participants: selectedAgents,
          rounds: 1,
        },
        (turn) => setLiveTurns((prev) => [...prev, turn]),
        controller.signal,
      );
      setDiscussionResult(res);
      void api
        .listProjectDiscussions(selectedProject.id)
        .then((res) => applyForProject(selectedProject.id, () => setSavedDiscussions(res)))
        .catch(() => undefined);
    } catch (e) {
      if (!controller.signal.aborted) {
        setDiscussionError(e instanceof Error ? e.message : "Discussion failed.");
      }
    } finally {
      setDiscussing(false);
    }
  };

  const toggleParticipant = (slug: string) => {
    setDiscussionTouched(true);
    setSelectedAgents((prev) => (prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug].slice(0, 6)));
  };

  const agentDisplayName = (slug: string) => agents.find((a) => a.slug === slug)?.displayName ?? slug;
  // Picker shows the first 14 by default (unchanged); a query searches all
  // agents so participants beyond the first 14 stay reachable.
  const participantQueryTrimmed = participantQuery.trim().toLowerCase();
  const participantMatches = participantQueryTrimmed
    ? agents.filter((a) =>
        [a.displayName, a.slug, a.description ?? "", ...a.skills]
          .join(" ")
          .toLowerCase()
          .includes(participantQueryTrimmed),
      )
    : agents;
  const participantOptions = participantMatches.slice(0, 14);
  const formatProjectDate = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? "—"
      : d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
  };

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Portfolio"
        title={`Projects (${projects.length})`}
        titleAccent="Projects"
        subtitle="Each project is bound to its own Hermes board, agents, and worktrees. Files are never moved."
        actions={
          <>
            <Button appearance="primary" className={styles.target44} onClick={() => setWizardOpen(true)}>
              New Project
            </Button>
            <Button
              appearance="secondary"
              className={styles.target44}
              icon={<ArrowDownloadRegular />}
              disabled={importing}
              onClick={() => void handleImport()}
            >
              {importing ? "Importing..." : "Import Existing Hermes Projects"}
            </Button>
          </>
        }
      />

      <Dialog open={wizardOpen} onOpenChange={(_ev, d) => !d.open && setWizardOpen(false)}>
        <DialogSurface style={{ maxWidth: "560px", width: "92vw", maxHeight: "calc(100dvh - 32px)" }}>
          <DialogBody>
            <DialogTitle>New Project</DialogTitle>
            <DialogContent style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <Caption1 className={styles.subtle}>
                Give the project a name and a short description. You can bind a Git repository and a SharePoint site now
                or later in Settings. Files are never moved.
              </Caption1>
              <div>
                <Caption1 className={styles.fieldLabel}>Project name</Caption1>
                <Input
                  style={{ width: "100%", minHeight: "44px" }}
                  aria-label="Project name"
                  placeholder="e.g. Atlas website redesign"
                  value={wizardName}
                  onChange={(_ev, d) => setWizardName(d.value)}
                />
              </div>
              <div>
                <Caption1 className={styles.fieldLabel}>What is this project about?</Caption1>
                <Textarea
                  aria-label="Project description"
                  placeholder="e.g. Redesign the customer portal and launch in March"
                  value={wizardDescription}
                  onChange={(_ev, d) => setWizardDescription(d.value)}
                />
              </div>
              <div>
                <Caption1 className={styles.fieldLabel}>Git repository folder (optional)</Caption1>
                <Input
                  style={{ width: "100%", minHeight: "44px" }}
                  aria-label="Git repository path"
                  placeholder="e.g. /Users/you/projects/atlas"
                  value={wizardRepo}
                  onChange={(_ev, d) => setWizardRepo(d.value)}
                />
              </div>
              <div>
                <Caption1 className={styles.fieldLabel}>SharePoint site (optional)</Caption1>
                {renderSharePointSiteField(wizardSharePoint, setWizardSharePoint, "SharePoint site ID")}
              </div>
              <div>
                <Caption1 className={styles.fieldLabel}>Lead agent</Caption1>
                <Input
                  style={{ width: "100%", minHeight: "44px" }}
                  aria-label="Chief agent slug"
                  placeholder="e.g. chief-of-staff"
                  value={wizardChief}
                  onChange={(_ev, d) => setWizardChief(d.value)}
                />
              </div>
              <Checkbox
                label="Also create the matching Hermes project (hermes project create)"
                checked={wizardHermes}
                onChange={(_ev, d) => setWizardHermes(d.checked === true)}
              />
              {wizardMsg && (
                <Text size={300} role="status" style={{ color: tokens.colorPaletteRedForeground1 }}>
                  {wizardMsg}
                </Text>
              )}
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" className={styles.target44} onClick={() => setWizardOpen(false)}>
                Cancel
              </Button>
              <Button
                appearance="primary"
                className={styles.target44}
                disabled={!wizardName.trim()}
                onClick={() => {
                  const slug =
                    wizardName
                      .trim()
                      .toLowerCase()
                      .replace(/[^a-z0-9-]+/g, "-")
                      .replace(/^-+|-+$/g, "")
                      .slice(0, 128) || "project";
                  const hermesCreate = wizardHermes
                    ? api.createHermesProject({
                        name: wizardName.trim(),
                        slug,
                        folders: wizardRepo.trim() ? [wizardRepo.trim()] : undefined,
                        primary: wizardRepo.trim() || undefined,
                        description: wizardDescription.trim() || undefined,
                      })
                    : Promise.resolve(null);
                  void hermesCreate
                    .then(() =>
                      wizardHermes
                        ? api
                            .importHermesProjects()
                            .then((list) => list.find((p) => p.slug === slug || p.hermesProjectSlug === slug) ?? null)
                            .catch(() => null)
                        : Promise.resolve(null),
                    )
                    .then(
                      (imported) =>
                        imported ??
                        api.upsertProject({
                          slug,
                          name: wizardName.trim(),
                          description: wizardDescription.trim(),
                          hermesProjectSlug: wizardHermes ? slug : null,
                          gitRepoPath: wizardRepo.trim() || null,
                          sharepointSiteId: wizardSharePoint.trim() || null,
                          plannerPlanId: null,
                          chiefAgentSlug: wizardChief.trim() || "chief-of-staff",
                        }),
                    )
                    .then((created) => {
                      setWizardOpen(false);
                      setWizardName("");
                      setWizardDescription("");
                      setWizardRepo("");
                      setWizardSharePoint("");
                      setWizardHermes(false);
                      onRefreshProjects();
                      setSelectedId(created.id);
                    })
                    .catch((e) => setWizardMsg(e instanceof Error ? e.message : "Could not create the project."));
                }}
              >
                Create Project
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      {projects.length === 0 ? (
        <EmptyState
          eyebrow="Nothing here yet"
          title="No projects yet"
          description="Import your existing Hermes projects to bind each workspace to its own board and worktrees. Files are never moved. Or create a new project to start from scratch."
          action={
            <Button appearance="primary" className={styles.target44} onClick={() => setWizardOpen(true)}>
              New Project
            </Button>
          }
        />
      ) : (
        <>
          <Input
            aria-label="Search projects"
            placeholder="Search projects by name or slug…"
            value={projectQuery}
            onChange={(_ev, d) => setProjectQuery(d.value)}
            style={{ maxWidth: "420px" }}
          />
          {projects.filter((p) =>
            projectQuery.trim()
              ? `${p.name} ${p.slug} ${p.description ?? ""}`.toLowerCase().includes(projectQuery.trim().toLowerCase())
              : true,
          ).length === 0 && (
            <Caption1 className={styles.subtle} role="status">
              No projects match “{projectQuery.trim()}”.{" "}
              <button
                type="button"
                onClick={() => setProjectQuery("")}
                style={{
                  background: "none",
                  border: "none",
                  padding: 0,
                  color: "inherit",
                  font: "inherit",
                  textDecoration: "underline",
                  cursor: "pointer",
                }}
              >
                Clear search
              </button>
            </Caption1>
          )}
          <div className={styles.portfolioList}>
            <div className={styles.portfolioHead} aria-hidden="true">
              <Caption1 className={styles.subtle} style={{ fontWeight: 600 }}>
                Project
              </Caption1>
              <Caption1 className={styles.subtle} style={{ fontWeight: 600 }}>
                Chief agent
              </Caption1>
              <Caption1 className={styles.subtle} style={{ fontWeight: 600 }}>
                Updated
              </Caption1>
              <Caption1 className={styles.subtle} style={{ fontWeight: 600 }}>
                Status
              </Caption1>
            </div>
            {projects
              .filter((p) =>
                projectQuery.trim()
                  ? `${p.name} ${p.slug} ${p.description ?? ""}`
                      .toLowerCase()
                      .includes(projectQuery.trim().toLowerCase())
                  : true,
              )
              .map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`${styles.projectRow} ${selectedProject?.id === p.id ? styles.projectRowSelected : ""}`}
                  aria-pressed={selectedProject?.id === p.id}
                  onClick={() => {
                    setConfirmingDeleteProject(false);
                    setSelectedId(p.id);
                  }}
                >
                  <span className={styles.projectNameCell}>
                    <Text
                      weight={selectedProject?.id === p.id ? "semibold" : "medium"}
                      size={300}
                      className={styles.ellipsisText}
                      title={p.name}
                    >
                      {p.name}
                    </Text>
                    <Caption1 className={`${styles.subtle} ${styles.ellipsisText}`} title={p.description || p.slug}>
                      {p.description || p.slug}
                    </Caption1>
                    <Caption1 className={`${styles.subtle} ${styles.ellipsisText}`}>
                      Board: {p.hermesKanbanBoard ?? "unbound"} · {p.approvalPolicy}
                    </Caption1>
                  </span>
                  <span className={styles.metaCell}>
                    <span className={styles.ellipsisText} title={agentDisplayName(p.chiefAgentSlug)}>
                      {agentDisplayName(p.chiefAgentSlug)}
                    </span>
                  </span>
                  <span className={`${styles.metaCell} ${styles.tabular}`}>
                    <span className={styles.ellipsisText}>{formatProjectDate(p.updatedAt)}</span>
                  </span>
                  <span className={styles.statusCell}>
                    <Badge appearance="tint" size="small">
                      {p.status}
                    </Badge>
                  </span>
                </button>
              ))}
          </div>
        </>
      )}

      {selectedProject && (
        <>
          <Divider />
          <div className={styles.header}>
            <div className={styles.selectedTitleWrap}>
              <Caption1 className={styles.eyebrow}>Selected project</Caption1>
              <Text
                weight="semibold"
                size={400}
                title={selectedProject.name}
                style={{
                  display: "-webkit-box",
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: "vertical",
                  overflow: "hidden",
                  overflowWrap: "anywhere",
                }}
              >
                {selectedProject.name}
              </Text>
              <Caption1 className={`${styles.subtle} ${styles.tabular}`} style={{ overflowWrap: "anywhere" }}>
                {selectedProject.status} · Board: {selectedProject.hermesKanbanBoard ?? "unbound"} · Chief:{" "}
                {agentDisplayName(selectedProject.chiefAgentSlug)} · Updated{" "}
                {formatProjectDate(selectedProject.updatedAt)}
              </Caption1>
              {selectedProject.description && (
                <Caption1 className={styles.subtle}>{selectedProject.description}</Caption1>
              )}
            </div>
            <div className={styles.tabScroll}>
              <TabList
                size="small"
                selectedValue={subTab}
                onTabSelect={(_ev, d) => setSubTab(d.value as "discussion" | "worktrees" | "deliverables" | "settings")}
                aria-label="Project sections"
              >
                <Tab value="discussion" icon={<PeopleTeamRegular />}>
                  Discussions <span data-tab-count>({savedDiscussions.length})</span>
                </Tab>
                <Tab value="worktrees" icon={<BranchRegular />}>
                  Worktrees <span data-tab-count>({worktrees.length})</span>
                </Tab>
                <Tab value="deliverables" icon={<DocumentRegular />}>
                  Deliverables <span data-tab-count>({worktrees.length})</span>
                </Tab>
                <Tab value="settings" icon={<SettingsRegular />}>
                  Settings
                </Tab>
              </TabList>
            </div>
          </div>

          {subTab === "discussion" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <Caption1 className={styles.eyebrow}>Discussion</Caption1>
              <Caption1 className={styles.subtle}>
                Choose two to six agents, ask a question, and get one bounded round back with a short synthesis you can
                post to Teams.
              </Caption1>
              {discussionError && (
                <div className={styles.errorBanner} role="alert">
                  <Text size={200} weight="semibold" style={{ color: tokens.colorPaletteRedForeground1 }}>
                    The discussion didn’t run
                  </Text>
                  <Caption1 style={{ color: tokens.colorPaletteRedForeground1 }}>{discussionError}</Caption1>
                  <Caption1 style={{ color: tokens.colorPaletteRedForeground1 }}>
                    Check your connection, then choose Run Discussion again.
                  </Caption1>
                </div>
              )}
              {agents.length > 14 && (
                <Input
                  style={{ flex: "1 1 240px", minWidth: 0, minHeight: "44px", maxWidth: "420px" }}
                  aria-label="Filter discussion agents"
                  placeholder="Filter agents by name or skill…"
                  value={participantQuery}
                  onChange={(_ev, data) => setParticipantQuery(data.value)}
                />
              )}
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                {participantOptions.map((a) => (
                  <Button
                    key={a.slug}
                    size="small"
                    className={styles.target44}
                    aria-pressed={selectedAgents.includes(a.slug)}
                    appearance={selectedAgents.includes(a.slug) ? "primary" : "outline"}
                    onClick={() => toggleParticipant(a.slug)}
                  >
                    {a.displayName}
                  </Button>
                ))}
              </div>
              <Caption1 className={`${styles.subtle} ${styles.tabular}`} role="status">
                {selectedAgents.length} of 2–6 agents selected
                {selectedAgents.length < 2 ? ". Pick at least one more to start." : "."}
                {participantQueryTrimmed && participantMatches.length > 14
                  ? ` Showing first 14 of ${participantMatches.length} matches.`
                  : ""}
                {participantQueryTrimmed && participantMatches.length === 0 ? " No agents match this filter." : ""}
              </Caption1>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <Input
                  style={{ flex: "1 1 240px", minWidth: 0, minHeight: "44px" }}
                  aria-label="Discussion topic"
                  placeholder="Ask a question or name a decision…"
                  value={topic}
                  onChange={(_ev, data) => setTopic(data.value)}
                />
                <Button
                  appearance="primary"
                  className={styles.target44}
                  disabled={discussing || selectedAgents.length < 2 || !topic.trim()}
                  onClick={() => void handleRunDiscussion()}
                >
                  {discussing ? <Spinner size="tiny" label="Running discussion" /> : "Run Discussion"}
                </Button>
                {discussing && (
                  <Button
                    appearance="secondary"
                    className={styles.target44}
                    onClick={() => discussionAbortRef.current?.abort()}
                  >
                    Cancel
                  </Button>
                )}
              </div>

              {(discussionResult || liveTurns.length > 0) && (
                <div role="log" aria-label="Discussion turns" className={styles.discussionDoc}>
                  {(discussionResult?.turns ?? liveTurns).map((turn) => (
                    <article key={turn.runId} className={styles.docRow}>
                      <div style={{ display: "flex", alignItems: "baseline", gap: "8px", flexWrap: "wrap" }}>
                        <Text weight="semibold" size={200}>
                          {agentDisplayName(turn.profileSlug)}
                        </Text>
                        <Caption1 className={`${styles.subtle} ${styles.tabular}`}>Round {turn.round}</Caption1>
                      </div>
                      <div style={{ marginTop: "4px" }}>
                        <MarkdownContent text={turn.text} />
                      </div>
                    </article>
                  ))}
                  {discussionResult && (
                    <div className={styles.synthesisBlock}>
                      <Caption1 className={styles.eyebrow}>Synthesis</Caption1>
                      <Text weight="semibold" size={300}>
                        Executive Synthesis
                      </Text>
                      <MarkdownContent text={discussionResult.synthesis} />
                      <div
                        style={{
                          display: "flex",
                          gap: "8px",
                          alignItems: "center",
                          marginTop: "6px",
                          flexWrap: "wrap",
                        }}
                      >
                        <Button
                          size="small"
                          appearance="secondary"
                          className={styles.target44}
                          onClick={() => void handlePostDiscussion(discussionResult.discussionId)}
                        >
                          Post synthesis to Teams channel
                        </Button>
                        {postMsg && (
                          <Text size={300} role="status">
                            {postMsg}
                          </Text>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {savedDiscussions.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "8px" }}>
                  <Caption1 className={styles.eyebrow}>Saved</Caption1>
                  <Text weight="semibold" size={300}>
                    Saved Discussions ({savedDiscussions.length})
                  </Text>
                  {savedDiscussions.map((disc) => (
                    <div key={disc.id} className={styles.docRow}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
                        <Text weight="semibold" size={300} style={{ minWidth: 0 }}>
                          {disc.topic}
                        </Text>
                        <Caption1 className={`${styles.subtle} ${styles.tabular}`}>
                          {new Date(disc.createdAt).toLocaleString()}
                        </Caption1>
                      </div>
                      <Caption1 className={styles.subtle}>
                        {disc.participants.map((slug) => agentDisplayName(slug)).join(", ")} ·{" "}
                        <span className={styles.tabular}>{disc.turns.length}</span> turn(s)
                      </Caption1>
                      {disc.synthesis ? (
                        <div style={{ marginTop: "4px" }}>
                          <Button
                            size="small"
                            appearance="subtle"
                            className={styles.target44}
                            onClick={() => void handlePostDiscussion(disc.id)}
                          >
                            Post synthesis to Teams channel
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
              {savedDiscussions.length === 0 && !discussionResult && liveTurns.length === 0 && (
                <div style={{ borderTop: `1px solid ${tokens.colorNeutralStroke2}`, marginTop: "8px" }}>
                  <EmptyState
                    eyebrow="Nothing here yet"
                    title="No discussions yet"
                    description="Choose at least two agents above, enter a topic, and run the first discussion. It will be saved here with its synthesis."
                  />
                </div>
              )}
            </div>
          )}

          {subTab === "worktrees" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <Caption1 className={styles.eyebrow}>Worktrees</Caption1>
              <Caption1 className={styles.subtle}>
                Each worktree is a separate copy of the repo where an agent can make changes safely. Create one from a
                branch, or open its diff to see exactly what changed before anything is pushed or merged.
              </Caption1>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <Input
                  style={{ flex: "1 1 220px", minWidth: 0, minHeight: "44px" }}
                  aria-label="New worktree branch"
                  placeholder="New branch name, e.g. h365/fix-login"
                  value={newWorktreeBranch}
                  onChange={(_ev, d) => setNewWorktreeBranch(d.value)}
                />
                <Button
                  size="small"
                  appearance="secondary"
                  className={styles.target44}
                  disabled={worktreeCreating || !newWorktreeBranch.trim() || !selectedProject.gitRepoPath}
                  onClick={() => {
                    if (!newWorktreeBranch.trim() || worktreeCreating) return;
                    setWorktreeCreating(true);
                    void api
                      .createWorktree(selectedProject.id, { branch: newWorktreeBranch.trim(), createBranch: true })
                      .then((res) => {
                        showWorktreeMsg(`Worktree created at ${res.destPath}`, "info");
                        setNewWorktreeBranch("");
                        return api.listProjectWorktrees(selectedProject.id);
                      })
                      .then((res) => applyForProject(selectedProject.id, () => setWorktrees(res)))
                      .catch((e) =>
                        showWorktreeMsg(e instanceof Error ? e.message : "Could not create the worktree.", "error"),
                      )
                      .finally(() => setWorktreeCreating(false));
                  }}
                >
                  Create Worktree
                </Button>
              </div>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <Button
                  size="small"
                  appearance="secondary"
                  className={styles.target44}
                  disabled={worktreePruneBusy}
                  onClick={() => {
                    setWorktreePruneBusy(true);
                    void api
                      .pruneWorktrees(selectedProject.id, { dryRun: true })
                      .then((res) => {
                        setWorktreePrunePreviewed(true);
                        showWorktreeMsg(
                          `Cleanup preview (nothing removed): ${String(res.output ?? JSON.stringify(res.plan ?? "")).slice(0, 600)}`,
                          "info",
                        );
                      })
                      .catch((e) =>
                        showWorktreeMsg(e instanceof Error ? e.message : "Could not preview cleanup.", "error"),
                      )
                      .finally(() => setWorktreePruneBusy(false));
                  }}
                >
                  Preview cleanup
                </Button>
                {worktreePrunePreviewed && (
                  <Button
                    size="small"
                    appearance="primary"
                    className={styles.target44}
                    disabled={worktreePruneBusy}
                    onClick={() => {
                      setWorktreePruneBusy(true);
                      void api
                        .pruneWorktrees(selectedProject.id, { dryRun: false })
                        .then(() => {
                          setWorktreePrunePreviewed(false);
                          showWorktreeMsg("Merged worktrees and branches reclaimed.", "info");
                          return api.listProjectWorktrees(selectedProject.id);
                        })
                        .then((res) => applyForProject(selectedProject.id, () => setWorktrees(res)))
                        .catch((e) =>
                          showWorktreeMsg(e instanceof Error ? e.message : "Could not clean up worktrees.", "error"),
                        )
                        .finally(() => setWorktreePruneBusy(false));
                    }}
                  >
                    Apply cleanup
                  </Button>
                )}
                <Input
                  style={{ flex: "1 1 200px", minWidth: 0, minHeight: "44px" }}
                  aria-label="Archived worktree name to restore"
                  placeholder="Archived tree name (from hermes worktree list)"
                  value={restoreArchiveName}
                  onChange={(_ev, d) => setRestoreArchiveName(d.value)}
                />
                <Button
                  size="small"
                  appearance="secondary"
                  className={styles.target44}
                  disabled={!restoreArchiveName.trim()}
                  onClick={() => {
                    void api
                      .restoreWorktree(selectedProject.id, { name: restoreArchiveName.trim() })
                      .then(() => {
                        showWorktreeMsg(`Archived worktree “${restoreArchiveName.trim()}” restored.`, "info");
                        setRestoreArchiveName("");
                        return api.listProjectWorktrees(selectedProject.id);
                      })
                      .then((res) => applyForProject(selectedProject.id, () => setWorktrees(res)))
                      .catch((e) =>
                        showWorktreeMsg(e instanceof Error ? e.message : "Could not restore the worktree.", "error"),
                      );
                  }}
                >
                  Restore archived
                </Button>
              </div>
              {!selectedProject.gitRepoPath && (
                <div className={styles.noticeBanner} role="status">
                  <Caption1>
                    No Git repository is bound yet. Add the repository folder in Settings, then you can create worktrees
                    here.
                  </Caption1>
                </div>
              )}
              {worktreeMsg &&
                (worktreeMsgKind === "info" ? (
                  <div className={styles.noticeBanner} role="status">
                    <Text size={300}>{worktreeMsg}</Text>
                  </div>
                ) : (
                  <div className={styles.errorBanner} role="alert">
                    <Text size={300}>{worktreeMsg}</Text>
                  </div>
                ))}
              {worktrees.length === 0 ? (
                <EmptyState
                  eyebrow="Nothing here yet"
                  title="No worktrees yet"
                  description="Create one from a branch above to give an agent an isolated copy of this repo. Existing worktrees will be listed here with their diffs."
                />
              ) : (
                worktrees.map((wt, idx) => {
                  const treePath = String(wt.path ?? wt.dir ?? "");
                  const diffText = worktreeDiffs[treePath];
                  return (
                    <div key={String(wt.path ?? wt.branch ?? wt.name ?? JSON.stringify(wt))} className={styles.docRow}>
                      <Text weight="semibold" size={300}>
                        {String(wt.branch ?? wt.name ?? `worktree-${idx + 1}`)}
                      </Text>
                      <div>
                        <Caption1 className={styles.subtle}>{treePath}</Caption1>
                      </div>
                      <div style={{ marginTop: "6px" }}>
                        <Button
                          size="small"
                          appearance="outline"
                          className={styles.target44}
                          disabled={!treePath}
                          onClick={() => {
                            if (diffText !== undefined) {
                              setWorktreeDiffs((prev) => {
                                const next = { ...prev };
                                delete next[treePath];
                                return next;
                              });
                              return;
                            }
                            void api
                              .getWorktreeDiff(selectedProject.id, treePath)
                              .then((res) =>
                                setWorktreeDiffs((prev) => ({
                                  ...prev,
                                  [treePath]: `${res.stat}\n${res.status}\n${res.diff}`,
                                })),
                              )
                              .catch((e) =>
                                showWorktreeMsg(e instanceof Error ? e.message : "Could not load the diff.", "error"),
                              );
                          }}
                        >
                          {diffText !== undefined ? "Hide Diff" : "View Diff"}
                        </Button>
                      </div>
                      {diffText !== undefined && (
                        <>
                          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable diff region must be keyboard-focusable to scroll */}
                          <section className={styles.diffPre} tabIndex={0} aria-label="Worktree diff">
                            {diffText || "(no uncommitted changes)"}
                          </section>
                        </>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {subTab === "deliverables" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <Caption1 className={styles.eyebrow}>Deliverables</Caption1>
              <Caption1 className={styles.subtle}>
                What each worktree changes, at a glance. Open a diff to review the exact edits before anything is pushed
                or merged.
              </Caption1>
              {worktreeMsg &&
                (worktreeMsgKind === "info" ? (
                  <div className={styles.noticeBanner} role="status">
                    <Text size={300}>{worktreeMsg}</Text>
                  </div>
                ) : (
                  <div className={styles.errorBanner} role="alert">
                    <Text size={300}>{worktreeMsg}</Text>
                  </div>
                ))}
              {worktrees.length === 0 ? (
                <EmptyState
                  eyebrow="Nothing here yet"
                  title="No deliverables yet"
                  description="Create a worktree from a branch and let an agent work there — its changed files will be summarized here."
                />
              ) : (
                worktrees.map((wt, idx) => {
                  const treePath = String(wt.path ?? wt.dir ?? "");
                  const branchName = String(wt.branch ?? wt.name ?? `worktree-${idx + 1}`);
                  const data = worktreeDiffData[treePath];
                  const files = data ? splitDiffByFile(data.diff) : [];
                  const changedMatch = data?.stat.match(/(\d+) files? changed/);
                  const summary = !data
                    ? "Loading diff…"
                    : changedMatch
                      ? `${changedMatch[1]} file${changedMatch[1] === "1" ? "" : "s"} changed`
                      : data.diff.trim() || data.stat.trim()
                        ? "Changes present"
                        : "No uncommitted changes";
                  const expanded = Boolean(worktreeExpanded[treePath]);
                  return (
                    <div key={String(wt.path ?? wt.branch ?? wt.name ?? JSON.stringify(wt))} className={styles.docRow}>
                      <Text weight="semibold" size={300}>
                        {branchName}
                      </Text>
                      <div>
                        <Caption1 className={styles.subtle}>
                          {treePath} · {summary}
                        </Caption1>
                      </div>
                      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "6px" }}>
                        <Button
                          size="small"
                          appearance="outline"
                          className={styles.target44}
                          disabled={!treePath || data === undefined}
                          aria-expanded={expanded}
                          onClick={() => {
                            if (!treePath) return;
                            setWorktreeExpanded((prev) => ({ ...prev, [treePath]: !prev[treePath] }));
                          }}
                        >
                          {expanded ? "Hide Diff" : "View Diff"}
                        </Button>
                        <Button
                          size="small"
                          appearance="outline"
                          className={styles.target44}
                          disabled={!treePath || verdictPosting === treePath}
                          onClick={() => void postVerdict(treePath, branchName, "approved")}
                        >
                          Approve in Teams
                        </Button>
                        <Button
                          size="small"
                          appearance="outline"
                          className={styles.target44}
                          disabled={!treePath || verdictPosting === treePath}
                          onClick={() => void postVerdict(treePath, branchName, "changes_requested")}
                        >
                          Request changes
                        </Button>
                      </div>
                      {verdictMsg[treePath] && (
                        <Caption1 role="status" className={styles.subtle}>
                          {verdictMsg[treePath]}
                        </Caption1>
                      )}
                      {expanded && data && (
                        <>
                          {data.stat && (
                            <>
                              {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable diff region must be keyboard-focusable to scroll */}
                              <section className={styles.diffPre} tabIndex={0} aria-label="Change summary">
                                {data.stat}
                              </section>
                            </>
                          )}
                          {data.status && (
                            <>
                              {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable diff region must be keyboard-focusable to scroll */}
                              <section className={styles.diffPre} tabIndex={0} aria-label="Git status">
                                {data.status}
                              </section>
                            </>
                          )}
                          {files.length === 0 ? (
                            <Caption1 className={styles.subtle}>
                              {(data.diff || data.stat).trim()
                                ? "No per-file hunks parsed."
                                : "No diff hunks — clean worktree."}
                            </Caption1>
                          ) : (
                            files.map((f) => {
                              const fileKey = `${treePath}|${f.header}`;
                              const fileOpen = Boolean(deliverableFileOpen[fileKey]);
                              return (
                                <div key={fileKey}>
                                  <Button
                                    size="small"
                                    appearance="subtle"
                                    className={styles.target44}
                                    style={{ maxWidth: "100%", height: "auto" }}
                                    aria-expanded={fileOpen}
                                    onClick={() =>
                                      setDeliverableFileOpen((prev) => ({ ...prev, [fileKey]: !prev[fileKey] }))
                                    }
                                  >
                                    <span style={{ overflowWrap: "anywhere", minWidth: 0 }}>
                                      {fileOpen ? "Hide " : "Show "}
                                      {f.header}
                                    </span>
                                  </Button>
                                  {fileOpen && (
                                    <>
                                      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable diff region must be keyboard-focusable to scroll */}
                                      <section className={styles.diffPre} tabIndex={0} aria-label="File diff">
                                        {f.body}
                                      </section>
                                    </>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {subTab === "settings" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "16px", maxWidth: "560px" }}>
              <Caption1 className={styles.eyebrow}>Settings</Caption1>
              <div>
                <Caption1 className={styles.fieldLabel}>Description</Caption1>
                <Textarea
                  style={{ width: "100%" }}
                  placeholder="What is this project about?"
                  aria-label="Project description"
                  value={editDescription}
                  onChange={(_ev, d) => setEditDescription(d.value)}
                />
              </div>
              <div>
                <Caption1 className={styles.fieldLabel}>Git repository folder</Caption1>
                <Input
                  style={{ width: "100%", minHeight: "44px" }}
                  placeholder="Folder on this computer, e.g. /Users/you/projects/atlas"
                  aria-label="Git repository path"
                  value={editGitRepo}
                  onChange={(_ev, d) => setEditGitRepo(d.value)}
                />
              </div>
              <div>
                <Caption1 className={styles.fieldLabel}>SharePoint site (optional)</Caption1>
                {renderSharePointSiteField(editSharePointSite, setEditSharePointSite, "SharePoint Site ID")}
              </div>
              <div>
                <Caption1 className={styles.fieldLabel}>Kanban board</Caption1>
                <Dropdown
                  aria-label="Kanban board"
                  value={selectedBoardLabel}
                  selectedOptions={editBoard ? [editBoard] : []}
                  onOptionSelect={(_ev, data) => setEditBoard(String(data.optionValue ?? ""))}
                  placeholder="(No board bound)"
                  style={{ width: "100%", maxWidth: "240px", minHeight: "44px" }}
                >
                  <Option value="" text="(No board bound)">
                    (No board bound)
                  </Option>
                  {kanbanBoards.map((b) => (
                    <Option key={b.slug} value={b.slug} text={`${b.name} (${b.slug})`}>
                      {b.name} ({b.slug})
                    </Option>
                  ))}
                </Dropdown>
                <Caption1 className={styles.subtle} style={{ display: "block", marginTop: "4px" }}>
                  The board this project’s Kanban tab shows. Leave unbound to show no board instead of another
                  project’s.
                </Caption1>
                <Button
                  size="small"
                  appearance="secondary"
                  className={styles.target44}
                  style={{ marginTop: "8px" }}
                  onClick={() =>
                    void api
                      .hermesProjectOps(selectedProject.id, {
                        action: "bind-board",
                        boardSlug: editBoard || null,
                      })
                      .then(() => {
                        setSettingsMsg("Board bound in Hermes.");
                        onRefreshProjects();
                      })
                      .catch((e) =>
                        setSettingsMsg(e instanceof Error ? e.message : "Could not bind the board in Hermes."),
                      )
                  }
                >
                  Bind board in Hermes
                </Button>
              </div>
              <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                <Caption1 className={styles.fieldLabel} style={{ marginBottom: 0 }}>
                  Approval policy
                </Caption1>
                {(["strict", "standard", "high_autonomy"] as const).map((pol) => (
                  <Button
                    key={pol}
                    size="small"
                    className={styles.target44}
                    aria-pressed={editPolicy === pol}
                    appearance={editPolicy === pol ? "primary" : "subtle"}
                    onClick={() => setEditPolicy(pol)}
                  >
                    {pol}
                  </Button>
                ))}
              </div>
              {settingsMsg &&
                (settingsMsg.startsWith("Project settings saved.") ? (
                  <div className={styles.noticeBanner} role="status">
                    <Caption1>{settingsMsg}</Caption1>
                  </div>
                ) : (
                  <div className={styles.errorBanner} role="alert">
                    <Caption1 style={{ color: tokens.colorPaletteRedForeground1 }}>{settingsMsg}</Caption1>
                  </div>
                ))}
              <div style={{ display: "flex", gap: "8px", justifyContent: "space-between", flexWrap: "wrap" }}>
                <Button
                  appearance="primary"
                  size="small"
                  className={styles.target44}
                  onClick={() =>
                    void api
                      .patchProject(selectedProject.id, {
                        description: editDescription,
                        gitRepoPath: editGitRepo || null,
                        sharepointSiteId: editSharePointSite || null,
                        approvalPolicy: editPolicy,
                        hermesKanbanBoard: editBoard || null,
                      })
                      .then(() => {
                        setSettingsMsg("Project settings saved.");
                        onRefreshProjects();
                      })
                      .catch((e) => setSettingsMsg(e instanceof Error ? e.message : "Save failed"))
                  }
                >
                  Save Settings
                </Button>
                {confirmingDeleteProject ? (
                  <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                    <Caption1 role="alert" style={{ color: tokens.colorPaletteRedForeground1 }}>
                      Delete “{selectedProject.name}” permanently? This cannot be undone.
                    </Caption1>
                    <Button
                      appearance="primary"
                      size="small"
                      className={styles.target44}
                      aria-label={`Confirm delete project ${selectedProject.name}`}
                      onClick={() => {
                        setConfirmingDeleteProject(false);
                        void api
                          .deleteProject(selectedProject.id)
                          .then(() => {
                            setSelectedId(null);
                            onRefreshProjects();
                          })
                          .catch((e) =>
                            setSettingsMsg(e instanceof Error ? e.message : "Could not delete the project."),
                          );
                      }}
                    >
                      Confirm delete
                    </Button>
                    <Button
                      appearance="subtle"
                      size="small"
                      className={styles.target44}
                      onClick={() => setConfirmingDeleteProject(false)}
                    >
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <Button
                    appearance="subtle"
                    size="small"
                    className={styles.target44}
                    icon={<DeleteRegular />}
                    onClick={() => setConfirmingDeleteProject(true)}
                  >
                    Delete Project
                  </Button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
