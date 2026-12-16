import {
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
  Skeleton,
  SkeletonItem,
  Text,
  Textarea,
  tokens,
} from "@fluentui/react-components";
import { ChevronDownRegular, ChevronRightRegular } from "@fluentui/react-icons";
import type { AgentProfile, ProjectContext } from "@hermes365/contracts";
import { PageHeader } from "@hermes365/ui";
import { useEffect, useRef, useState } from "react";
import type { Hermes365ApiClient, KanbanAssigneeDto, KanbanTaskDto } from "../api/client.js";
import { ProviderModelSelect, type ModelProviderOption } from "../components/provider-model-select.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "24px",
    padding: "24px clamp(16px, 4vw, 32px) 40px",
    maxWidth: "1160px",
    "@media (min-width: 1600px)": {
      // Ultrawide Teams panes: fill the canvas (columns stretch 1fr below)
      // instead of centering a 1440px column in dead space.
      maxWidth: "none",
    },
    width: "100%",
    boxSizing: "border-box",
    margin: "0 auto",
  },
  col: {
    minWidth: "248px",
    maxWidth: "280px",
    flex: "0 0 256px",
    "@media (max-width: 1599px)": { flex: "0 0 208px", minWidth: "208px" },
    // Ultrawide: let the seven status columns stretch to fill the 1440px
    // page (equal 1fr tracks) instead of leaving dead space at the right.
    "@media (min-width: 1600px)": {
      flex: "1 1 0",
      minWidth: "0px",
      maxWidth: "none",
    },
    maxHeight: "62vh",
    overflowY: "auto",
    scrollSnapAlign: "start",
    padding: "12px 4px",
    backgroundColor: "transparent",
    borderTop: `1px solid ${tokens.colorNeutralStroke1}`,
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    boxSizing: "border-box",
  },
  colEmpty: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    padding: "12px 4px",
  },
  colHeader: {
    margin: 0,
    display: "flex",
    alignItems: "baseline",
    gap: "8px",
    padding: "0px 4px 8px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  columns: {
    display: "flex",
    gap: "16px",
    overflowX: "auto",
    // No fade mask: the peek column stays fully legible and the scroll
    // affordance is the scrollbar + snap stops, not a clipped gradient.
    scrollSnapType: "x proximity",
    maxWidth: "100%",
    minWidth: 0,
    boxSizing: "border-box",
    scrollbarGutter: "stable",
    paddingBottom: "8px",
    alignItems: "flex-start",
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
      outlineOffset: "2px",
    },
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
  ellipsisText: {
    display: "block",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  cardTitleClamp: {
    display: "-webkit-box",
    WebkitLineClamp: 2,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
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
  fieldLabel: {
    display: "block",
    color: tokens.colorNeutralForeground2,
    fontWeight: tokens.fontWeightSemibold,
    marginBottom: "2px",
  },
  noticeBanner: {
    padding: "10px 14px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground2,
  },
  subtle: {
    color: tokens.colorNeutralForeground3,
  },
  tabular: {
    fontVariantNumeric: "tabular-nums",
  },
  target44: {
    minHeight: "44px",
    // Disabled primaries keep a legible label (Fluent disabled foreground
    // token renders near-invisible pale on light surfaces).
    ":disabled": { color: tokens.colorNeutralForeground3 },
  },
  taskActionButton: {
    minHeight: "44px",
    ":disabled": { color: tokens.colorNeutralForeground3 },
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
});

export interface KanbanViewProps {
  api: Hermes365ApiClient;
  projects: ProjectContext[];
  agents: AgentProfile[];
  /** Navigate to the Projects page (e.g. to bind a board in project settings). */
  onOpenProjects: () => void;
  /** Shared App-level selection (null = first project). */
  selectedProjectId: string | null;
  onSelectProject: (id: string | null) => void;
  /** Owner role gates board administration (create/rename/archive/repair) server-side; hide those controls otherwise. */
  canManageBoard?: boolean;
  /** Re-fetch projects after binding a newly created board. */
  onProjectsChanged?: () => void;
}

// Canonical Hermes workflow columns (kanban_workflow.DEFAULT_WORKFLOW):
// dashboard order triage → todo → scheduled → ready → running → blocked →
// review → done. The working status is "running" (not "in_progress") —
// with the old spelling, actively-running tasks matched no column.
const STATUSES = ["triage", "todo", "scheduled", "ready", "running", "blocked", "review", "done"];

const COLUMN_LABELS: Record<string, string> = {
  triage: "Triage",
  todo: "To do",
  scheduled: "Scheduled",
  ready: "Ready",
  running: "Running",
  blocked: "Blocked",
  review: "Review",
  done: "Done",
};

const COLUMN_EMPTY_COPY: Record<string, string> = {
  triage: "Nothing here yet. Unspecified ideas land here for a specifier to flesh out.",
  todo: "Nothing here yet. Add a task above to queue it here.",
  scheduled: "Nothing here yet. Scheduled tasks will appear here.",
  ready: "Nothing here yet. Tasks promoted to ready land here.",
  running: "Nothing here yet. Tasks being worked on show up here.",
  blocked: "Nothing here yet. Blocked tasks surface here so they don't get lost.",
  review: "Nothing here yet. Tasks awaiting review will appear here.",
  done: "Nothing here yet. Finished tasks collect here.",
};

/**
 * Standalone Kanban page (extracted from ProjectsView): one project's Hermes
 * board (columns, task creation/swarm, and the task detail drawer), with its
 * own project selector. Projects that have no board bound show an
 * unbound notice instead of another project's board.
 */
export function KanbanView({
  api,
  projects,
  agents,
  onOpenProjects,
  selectedProjectId,
  onSelectProject,
  // Fail-closed default (Round 48): board admin UI only when the shell
  // positively passes an owner's grant; the server still enforces.
  canManageBoard = false,
  onProjectsChanged,
}: KanbanViewProps) {
  const styles = useStyles();
  const selectedId = selectedProjectId;
  const setSelectedId = onSelectProject;
  const selectedProject = projects.find((p) => p.id === selectedId) ?? projects[0] ?? null;
  const selectedProjectIdRef = useRef<string | null>(null);
  selectedProjectIdRef.current = selectedProject?.id ?? null;
  const applyForProject = (pid: string, apply: () => void) => {
    if (selectedProjectIdRef.current === pid) apply();
  };
  const [loadError, setLoadError] = useState<string | null>(null);
  const [boardLoaded, setBoardLoaded] = useState(false);

  const [tasks, setTasks] = useState<KanbanTaskDto[]>([]);
  const [activeTask, setActiveTask] = useState<KanbanTaskDto | null>(null);
  const [taskComment, setTaskComment] = useState("");
  const [reviewReason, setReviewReason] = useState("");
  const [linkParentId, setLinkParentId] = useState("");
  const [modelProviders, setModelProviders] = useState<ModelProviderOption[]>([]);
  const [modelProviderSlug, setModelProviderSlug] = useState("");
  const [modelSelection, setModelSelection] = useState("");
  const [specOutput, setSpecOutput] = useState<string | null>(null);
  const [taskAssignee, setTaskAssignee] = useState("");
  const [reclaimChecked, setReclaimChecked] = useState(false);
  const [taskActionMsg, setTaskActionMsg] = useState<string | null>(null);
  const [plannerPlanId, setPlannerPlanId] = useState("");
  const [plannerBucketId, setPlannerBucketId] = useState("");
  const [plannerPlans, setPlannerPlans] = useState<Array<{ id: string; title: string }>>([]);
  const [plannerBuckets, setPlannerBuckets] = useState<Array<{ id: string; name: string }>>([]);
  const [plannerPlansAttempted, setPlannerPlansAttempted] = useState(false);
  const [plannerBucketsForPlanId, setPlannerBucketsForPlanId] = useState<string | null>(null);
  const [taskDetailOpen, setTaskDetailOpen] = useState(false);
  const [taskDetailText, setTaskDetailText] = useState("");
  const [taskDetailBusy, setTaskDetailBusy] = useState(false);
  const [taskEditTitle, setTaskEditTitle] = useState("");
  const [taskEditBody, setTaskEditBody] = useState("");
  const [taskEditPriority, setTaskEditPriority] = useState("");
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskBody, setNewTaskBody] = useState("");
  const [newTaskAssignee, setNewTaskAssignee] = useState("");
  const [newTaskPriority, setNewTaskPriority] = useState("");
  const [newTaskParents, setNewTaskParents] = useState<string[]>([]);
  const [newTaskTriage, setNewTaskTriage] = useState(false);
  const [newTaskWorkspace, setNewTaskWorkspace] = useState("");
  const [newTaskGoal, setNewTaskGoal] = useState(false);
  const [newTaskGoalTurns, setNewTaskGoalTurns] = useState("");
  const [createDetailsOpen, setCreateDetailsOpen] = useState(false);
  const [taskSearch, setTaskSearch] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState("");
  const [expandedColumns, setExpandedColumns] = useState<Record<string, boolean>>({});
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [cardCollapseOverrides, setCardCollapseOverrides] = useState<Record<string, boolean>>({});
  const [pendingBatchAction, setPendingBatchAction] = useState<"complete" | "archive" | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [assignees, setAssignees] = useState<KanbanAssigneeDto[]>([]);
  // Assignee-load failure is distinct from "no agents": without this flag a
  // failed load silently renders an empty filter (Round 50 truthfulness).
  const [assigneesFailed, setAssigneesFailed] = useState(false);
  const [assigneesRetry, setAssigneesRetry] = useState(0);
  const [diagnostics, setDiagnostics] = useState<unknown>(null);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [boardBusy, setBoardBusy] = useState(false);
  const [boardToolsOpen, setBoardToolsOpen] = useState(false);
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [dispatchDryRun, setDispatchDryRun] = useState(true);
  const [dispatchOutput, setDispatchOutput] = useState<string | null>(null);
  const [newBoardSlug, setNewBoardSlug] = useState("");
  const [newBoardName, setNewBoardName] = useState("");
  const [boardCreating, setBoardCreating] = useState(false);
  const [boardImportPath, setBoardImportPath] = useState("");
  const [boardImportSlug, setBoardImportSlug] = useState("");
  const [boardImporting, setBoardImporting] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [workdirValue, setWorkdirValue] = useState("");
  const [exportPath, setExportPath] = useState("");
  const [archiveBoardConfirming, setArchiveBoardConfirming] = useState(false);
  const [taskShow, setTaskShow] = useState<Record<string, unknown> | null>(null);
  const [taskAttachments, setTaskAttachments] = useState<unknown>(null);
  const [attachPath, setAttachPath] = useState("");
  const [taskLogText, setTaskLogText] = useState<string | null>(null);
  const [taskContextText, setTaskContextText] = useState<string | null>(null);
  const [notifySubs, setNotifySubs] = useState<unknown>(null);
  const [notifyPlatform, setNotifyPlatform] = useState("teams");
  const [notifyChatId, setNotifyChatId] = useState("");
  const [notifyThreadId, setNotifyThreadId] = useState("");
  const [moveBusy, setMoveBusy] = useState(false);
  const [editResult, setEditResult] = useState("");
  const [editSummary, setEditSummary] = useState("");
  const [swarmGoal, setSwarmGoal] = useState("");
  const [swarmVerifier, setSwarmVerifier] = useState("");
  const [swarmSynthesizer, setSwarmSynthesizer] = useState("");
  const [swarmWorkersText, setSwarmWorkersText] = useState("");
  const [taskCreating, setTaskCreating] = useState(false);
  const [transitioningTaskId, setTransitioningTaskId] = useState<string | null>(null);
  const [swarmLaunching, setSwarmLaunching] = useState(false);
  const [swarmOpen, setSwarmOpen] = useState(false);
  const [drawerSaving, setDrawerSaving] = useState(false);
  const plannerBucketsRequestRef = useRef(0);
  const agentDisplayName = (slug: string) => agents.find((a) => a.slug === slug)?.displayName ?? slug;
  // Canonical columns first; any status Hermes returns that we don't know
  // yet still gets a column so no task is invisible.
  const statuses = [
    ...STATUSES,
    ...[...new Set(tasks.map((t) => t.status))].filter((s) => !STATUSES.includes(s)).sort(),
  ];
  const columnLabels = COLUMN_LABELS;
  const columnEmptyCopy = COLUMN_EMPTY_COPY;
  const trimmedSearch = taskSearch.trim().toLowerCase();
  const visibleTasks = tasks.filter(
    (t) =>
      (!assigneeFilter || t.assignee === assigneeFilter) &&
      (!trimmedSearch ||
        t.title.toLowerCase().includes(trimmedSearch) ||
        (t.assignee ?? "").toLowerCase().includes(trimmedSearch) ||
        agentDisplayName(t.assignee ?? "")
          .toLowerCase()
          .includes(trimmedSearch) ||
        t.id.toLowerCase().includes(trimmedSearch)),
  );
  const filtering = trimmedSearch !== "" || assigneeFilter !== "";
  // Assignee choices: Hermes profiles plus any board-only assignees
  // (e.g. legacy slugs) reported by `kanban assignees`.
  const agentOptions = (() => {
    const bySlug = new Map<string, string>();
    for (const a of agents) bySlug.set(a.slug, a.displayName);
    for (const a of assignees) if (!bySlug.has(a.name)) bySlug.set(a.name, a.name);
    return [...bySlug.entries()].map(([slug, displayName]) => ({ slug, displayName }));
  })();

  // Load the selected project's board; cancellation-guarded + drawer reset
  // so a slower earlier response (or an open drawer) never leaks across
  // project switches.
  const prevBoardProjectRef = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally keyed by project id + bound board only
  useEffect(() => {
    if (!selectedProject) return;
    let cancelled = false;
    setBoardLoaded(false);
    setActiveTask(null);
    // Clear stale messages on PROJECT switch only — a board bind reload for
    // the same project must not swallow its own success message.
    if (prevBoardProjectRef.current !== selectedProject.id) {
      setTaskActionMsg(null);
      prevBoardProjectRef.current = selectedProject.id;
    }
    setSelectedTaskIds([]);
    setPendingBatchAction(null);
    setTaskSearch("");
    setAssigneeFilter("");
    setExpandedColumns({});
    setNewTaskParents([]);
    setDiagnostics(null);
    setDiagnosticsOpen(false);
    void api
      .getProjectKanban(selectedProject.id)
      .then((res) => {
        if (cancelled) return;
        setTasks(res.tasks);
        setLoadError(null);
        setBoardLoaded(true);
      })
      .catch((e) => {
        if (cancelled) return;
        setTasks([]);
        setLoadError(e instanceof Error ? e.message : "Could not load the Kanban board.");
        setBoardLoaded(true);
      });
    if (selectedProject.hermesKanbanBoard) {
      setAssigneesFailed(false);
      void api
        .listKanbanAssignees(selectedProject.id)
        .then((list) => {
          if (!cancelled) setAssignees(list);
        })
        .catch(() => {
          if (!cancelled) {
            setAssignees([]);
            setAssigneesFailed(true);
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [api, selectedProject?.id, selectedProject?.hermesKanbanBoard, assigneesRetry]);

  // Prefill the task edit fields whenever a different task is opened. Keyed
  // by task id (not object identity) so a board reload after saving does not
  // reset in-progress edits. The --json list payload carries body/priority/
  // result; the text fallback simply leaves those blank.
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally keyed by task id only
  useEffect(() => {
    if (!activeTask) return;
    const extended = activeTask as KanbanTaskDto & { description?: unknown };
    setTaskEditTitle(activeTask.title ?? "");
    const bodyText =
      typeof extended.body === "string"
        ? extended.body
        : typeof extended.description === "string"
          ? extended.description
          : "";
    setTaskEditBody(bodyText);
    setTaskEditPriority(extended.priority != null ? String(extended.priority) : "");
    setEditResult(typeof extended.result === "string" ? extended.result : "");
    setEditSummary("");
  }, [activeTask?.id]);

  // Load structured detail (comments/parents/children/runs/events),
  // attachments, and notify subscriptions for the open task.
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally keyed by task id + project id only
  useEffect(() => {
    if (!activeTask || !selectedProject) return;
    let cancelled = false;
    const pid = selectedProject.id;
    const tid = activeTask.id;
    setTaskShow(null);
    setTaskAttachments(null);
    setNotifySubs(null);
    setAttachPath("");
    setTaskLogText(null);
    setTaskContextText(null);
    void api
      .getKanbanTaskDetailJson(pid, tid)
      .then((d) => {
        if (!cancelled) setTaskShow(d);
      })
      .catch(() => {
        if (!cancelled) setTaskShow(null);
      });
    void api
      .listKanbanAttachments(pid, tid)
      .then((a) => {
        if (!cancelled) setTaskAttachments(a);
      })
      .catch(() => {
        if (!cancelled) setTaskAttachments([]);
      });
    void api
      .listKanbanNotify(pid, tid)
      .then((n) => {
        if (!cancelled) setNotifySubs(n);
      })
      .catch(() => {
        if (!cancelled) setNotifySubs([]);
      });
    return () => {
      cancelled = true;
    };
  }, [api, activeTask?.id, selectedProject?.id]);

  // Load the provider/model catalog for the task model override dropdowns,
  // preselecting the task's current override when it has one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally keyed by task id only
  useEffect(() => {
    if (!activeTask) return;
    let cancelled = false;
    const overrideModel = activeTask.modelOverride ?? "";
    const overrideProvider = activeTask.providerOverride ?? "";
    setModelSelection(overrideModel);
    setModelProviderSlug(overrideProvider);
    void api
      .getModelOptions()
      .then((res) => {
        if (cancelled) return;
        setModelProviders(res.providers);
        const bySlug = res.providers.find((p) => p.slug === overrideProvider);
        const byModel = overrideModel ? res.providers.find((p) => p.models.includes(overrideModel)) : undefined;
        const fallback = res.providers.find((p) => p.is_current) ?? res.providers[0];
        const initial = bySlug ?? byModel ?? fallback;
        if (initial) {
          setModelProviderSlug(initial.slug);
          if (!overrideModel || initial.models.includes(overrideModel)) {
            setModelSelection(overrideModel || initial.models[0] || "");
          }
        }
      })
      .catch(() => {
        if (!cancelled) setModelProviders([]);
      });
    return () => {
      cancelled = true;
    };
  }, [api, activeTask?.id]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally keyed by task id only, so it resets per-task detail state on selection change; the setters read no reactive values
  useEffect(() => {
    setTaskDetailOpen(false);
    setTaskDetailText("");
    setTaskDetailBusy(false);
  }, [activeTask?.id]);
  // Load Planner plans when the task dialog (Planner section) opens so the
  // pickers can replace the manual ID inputs. Failure/empty keeps manual
  // entry available; reopening retries (e.g. after connecting Microsoft 365).
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally keyed by task id only
  useEffect(() => {
    if (!activeTask) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await api.listPlannerPlans();
        if (cancelled) return;
        setPlannerPlans(res ?? []);
        setPlannerPlansAttempted(true);
      } catch {
        if (cancelled) return;
        setPlannerPlans([]);
        setPlannerPlansAttempted(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, activeTask?.id]);
  const loadPlannerBuckets = (planId: string) => {
    const trimmed = planId.trim();
    if (!trimmed) return;
    const requestId = ++plannerBucketsRequestRef.current;
    void (async () => {
      try {
        const res = await api.listPlannerBuckets(trimmed);
        if (plannerBucketsRequestRef.current !== requestId) return;
        setPlannerBuckets(res ?? []);
        setPlannerBucketsForPlanId(trimmed);
      } catch {
        if (plannerBucketsRequestRef.current !== requestId) return;
        setPlannerBuckets([]);
        setPlannerBucketsForPlanId(trimmed);
      }
    })();
  };
  const activeTaskPriorityValue = activeTask
    ? (activeTask as KanbanTaskDto & { priority?: unknown }).priority
    : undefined;
  const showTaskPriority = activeTaskPriorityValue != null && String(activeTaskPriorityValue) !== "";
  // Structured `show --json` detail, read defensively (field shapes vary).
  const showRecord = (taskShow ?? {}) as Record<string, unknown>;
  const showTaskObj = (showRecord.task && typeof showRecord.task === "object" ? showRecord.task : {}) as Record<
    string,
    unknown
  >;
  const showParents = (Array.isArray(showRecord.parents) ? showRecord.parents : []).filter(
    (v): v is string => typeof v === "string",
  );
  const showChildren = (Array.isArray(showRecord.children) ? showRecord.children : []).filter(
    (v): v is string => typeof v === "string",
  );
  const showComments = (Array.isArray(showRecord.comments) ? showRecord.comments : []).filter(
    (v): v is Record<string, unknown> => typeof v === "object" && v !== null,
  );
  const showEvents = (Array.isArray(showRecord.events) ? showRecord.events : []).filter(
    (v): v is Record<string, unknown> => typeof v === "object" && v !== null,
  );
  const showRuns = (Array.isArray(showRecord.runs) ? showRecord.runs : []).filter(
    (v): v is Record<string, unknown> => typeof v === "object" && v !== null,
  );
  const showLatestSummary = typeof showRecord.latest_summary === "string" ? showRecord.latest_summary : "";
  const showBodyText = typeof showTaskObj.body === "string" ? showTaskObj.body : "";
  const showResultText = typeof showTaskObj.result === "string" ? showTaskObj.result : "";
  const attachmentRows = (Array.isArray(taskAttachments) ? taskAttachments : []).filter(
    (v): v is Record<string, unknown> => typeof v === "object" && v !== null,
  );
  const notifyRows = (Array.isArray(notifySubs) ? notifySubs : []).filter(
    (v): v is Record<string, unknown> => typeof v === "object" && v !== null,
  );
  const plannerBucketsForSelectedPlan = plannerPlanId.trim() !== "" && plannerBucketsForPlanId === plannerPlanId.trim();
  const showPlannerManualCaption =
    (plannerPlansAttempted && plannerPlans.length === 0) ||
    (plannerBucketsForSelectedPlan && plannerBuckets.length === 0);

  const handleCreateTask = () => {
    if (!selectedProject || taskCreating || !newTaskTitle.trim() || loadError) return;
    setTaskCreating(true);
    const title = newTaskTitle.trim();
    const body = newTaskBody.trim();
    const priority = newTaskPriority === "" ? undefined : Number(newTaskPriority);
    const goalTurns = Number.parseInt(newTaskGoalTurns, 10);
    void api
      .createKanbanTask(selectedProject.id, {
        title,
        ...(body ? { body } : {}),
        ...(newTaskAssignee ? { assignee: newTaskAssignee } : {}),
        ...(priority !== undefined && Number.isFinite(priority) ? { priority } : {}),
        ...(newTaskParents.length ? { parents: newTaskParents } : {}),
        ...(newTaskTriage ? { triage: true } : {}),
        ...(newTaskWorkspace ? { workspace: newTaskWorkspace } : {}),
        ...(newTaskGoal ? { goal: true } : {}),
        ...(newTaskGoal && Number.isFinite(goalTurns) && goalTurns > 0 ? { goalMaxTurns: goalTurns } : {}),
      })
      .then(() => api.getProjectKanban(selectedProject.id))
      .then((res) => {
        applyForProject(selectedProject.id, () => setTasks(res.tasks));
        setNewTaskTitle("");
        setNewTaskBody("");
        setNewTaskAssignee("");
        setNewTaskPriority("");
        setNewTaskParents([]);
        setNewTaskTriage(false);
        setNewTaskWorkspace("");
        setNewTaskGoal(false);
        setNewTaskGoalTurns("");
        setCreateDetailsOpen(false);
        setTaskActionMsg(`Task created: ${title}`);
      })
      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Could not create task"))
      .finally(() => setTaskCreating(false));
  };
  const handleLaunchSwarm = () => {
    if (!selectedProject || swarmLaunching || !swarmGoal.trim() || !swarmVerifier || !swarmSynthesizer || loadError) {
      if (!swarmVerifier || !swarmSynthesizer) {
        setTaskActionMsg("Choose a verifier and a synthesizer profile before launching a swarm.");
      }
      return;
    }
    // Optional workers: one per line as profile:Title[:skill1,skill2].
    // Split on the first two colons only so a malformed extra segment is
    // caught by validation below instead of silently mangling the title.
    const workers: Array<{ profile: string; title: string; skills?: string[] }> = [];
    for (const rawLine of swarmWorkersText.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const first = line.indexOf(":");
      const second = first >= 0 ? line.indexOf(":", first + 1) : -1;
      const profile = (first >= 0 ? line.slice(0, first) : line).trim();
      const title = (second >= 0 ? line.slice(first + 1, second) : first >= 0 ? line.slice(first + 1) : "").trim();
      const skillsPart = second >= 0 ? line.slice(second + 1).trim() : "";
      if (!profile || !title || title.includes(",")) {
        setTaskActionMsg(
          `Worker line "${line}" must look like profile:Title[:skill1,skill2] (title without ":" or ",").`,
        );
        return;
      }
      const skills = skillsPart
        ? skillsPart
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
      workers.push({ profile, title, skills });
    }
    setSwarmLaunching(true);
    void api
      .launchKanbanSwarm(selectedProject.id, {
        goal: swarmGoal.trim(),
        verifier: swarmVerifier,
        synthesizer: swarmSynthesizer,
        workers: workers.length > 0 ? workers : undefined,
      })
      .then(() => api.getProjectKanban(selectedProject.id))
      .then((res) => {
        applyForProject(selectedProject.id, () => setTasks(res.tasks));
        setSwarmGoal("");
        setSwarmWorkersText("");
        setTaskActionMsg("Swarm launched.");
      })
      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Could not launch swarm"))
      .finally(() => setSwarmLaunching(false));
  };

  const reloadBoard = () => {
    if (!selectedProject) return Promise.resolve();
    return api
      .getProjectKanban(selectedProject.id)
      .then((res) => {
        applyForProject(selectedProject.id, () => {
          setTasks(res.tasks);
          if (activeTask) {
            const fresh = res.tasks.find((t) => t.id === activeTask.id);
            if (fresh) setActiveTask(fresh);
          }
        });
      })
      .catch(() => {
        // Callers invoke reloadBoard AFTER their mutation succeeded, then
        // announce success. Swallowing the refresh error made them declare
        // "Moved/Completed" over a stale board. Reject with a truthful
        // message instead so the caller's catch says what happened; the
        // board's own Retry banner remains the recovery path.
        throw new Error("Your change was saved, but the board could not be refreshed — use Retry to reload it.");
      });
  };

  const openTaskById = (taskId: string) => {
    const found = tasks.find((t) => t.id === taskId);
    if (found) {
      setActiveTask(found);
      setTaskAssignee(found.assignee ?? "");
    } else {
      setActiveTask({
        id: taskId,
        title: taskId,
        status: "unknown",
        assignee: null,
        boardSlug: selectedProject?.hermesKanbanBoard ?? "",
      });
      setTaskAssignee("");
    }
    setTaskComment("");
    setTaskActionMsg(null);
  };

  // Manual moves the Hermes CLI supports, by current status (subset of the
  // gateway manual-move matrix reachable via CLI commands). Destinations
  // with no CLI path (→ triage, done → anything) are intentionally absent.
  const MOVE_ACTIONS: Record<string, Array<{ to: string; label: string; action: string }>> = {
    triage: [{ to: "todo", label: "To do (specify)", action: "specify" }],
    todo: [
      { to: "scheduled", label: "Scheduled", action: "schedule" },
      { to: "ready", label: "Ready", action: "promote" },
    ],
    scheduled: [
      { to: "ready", label: "Ready", action: "unblock" },
      { to: "todo", label: "To do (while parents open)", action: "unblock" },
    ],
    ready: [
      { to: "scheduled", label: "Scheduled", action: "schedule" },
      { to: "blocked", label: "Blocked", action: "block" },
      { to: "review", label: "Review", action: "request-review" },
      { to: "done", label: "Done", action: "complete" },
    ],
    running: [
      { to: "ready", label: "Ready (release claim)", action: "reclaim" },
      { to: "scheduled", label: "Scheduled", action: "schedule" },
      { to: "blocked", label: "Blocked", action: "block" },
      { to: "review", label: "Review", action: "request-review" },
      { to: "done", label: "Done (force)", action: "complete-force" },
    ],
    blocked: [
      { to: "ready", label: "Ready", action: "unblock" },
      { to: "todo", label: "To do (while parents open)", action: "unblock" },
      { to: "done", label: "Done", action: "complete" },
    ],
    review: [
      { to: "ready", label: "Ready (reopen review)", action: "reopen-review" },
      { to: "todo", label: "To do (reopen review)", action: "reopen-review" },
      { to: "done", label: "Done", action: "complete" },
    ],
    done: [],
  };

  // Single dispatch for every manual-move action (dialog dropdown and the
  // card keyboard model below share it so the two paths cannot drift).
  const runKanbanMoveAction = (pid: string, tid: string, action: string): Promise<unknown> => {
    switch (action) {
      case "complete":
        return api.completeKanbanTask(pid, tid);
      case "complete-force":
        return api.completeKanbanTask(pid, tid, { force: true });
      case "block":
      case "unblock":
      case "request-review":
        return api.transitionKanbanTask(pid, tid, action);
      case "reclaim":
        return api.reclaimKanbanTask(pid, tid);
      case "schedule":
      case "promote":
      case "reopen-review":
      case "specify":
        return api.kanbanTaskAction(pid, tid, action, {});
      default:
        return Promise.reject(new Error(`Unsupported move: ${action}`));
    }
  };

  const executeMove = (action: string, label: string) => {
    if (!activeTask || !selectedProject || moveBusy) return;
    setMoveBusy(true);
    const pid = selectedProject.id;
    const tid = activeTask.id;
    const run = (): Promise<unknown> => runKanbanMoveAction(pid, tid, action);
    void run()
      .then(() => reloadBoard())
      .then(() => setTaskActionMsg(`Moved to ${label}.`))
      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Move failed"))
      .finally(() => setMoveBusy(false));
  };

  /**
   * Card keyboard model (the keyboard alternative to any future drag):
   * ↑/↓ move focus between cards in the same column; Ctrl/⌘+←/→ moves the
   * task to the adjacent column via the same MOVE_ACTIONS matrix the dialog
   * dropdown uses (no direct action = honest message, never a silent no-op).
   * Focus returns to the moved card's title button after the board reloads.
   */
  const handleCardTitleKeyDown = (
    ev: React.KeyboardEvent<HTMLElement>,
    task: { id: string; status: string },
    status: string,
  ) => {
    const isNavigate = ev.key === "ArrowDown" || ev.key === "ArrowUp";
    const isMove = (ev.ctrlKey || ev.metaKey) && (ev.key === "ArrowLeft" || ev.key === "ArrowRight");
    if (!isNavigate && !isMove) return;
    ev.preventDefault();
    if (isNavigate) {
      const col = ev.currentTarget.closest<HTMLElement>("[data-kanban-column]");
      if (!col) return;
      const titles = [...col.querySelectorAll<HTMLElement>("[data-kanban-task-title]")];
      const idx = titles.indexOf(ev.currentTarget);
      titles[idx + (ev.key === "ArrowDown" ? 1 : -1)]?.focus();
      return;
    }
    if (!selectedProject || moveBusy) return;
    const target = STATUSES[STATUSES.indexOf(status) + (ev.key === "ArrowRight" ? 1 : -1)];
    if (!target) return;
    const action = (MOVE_ACTIONS[status] ?? []).find((a) => a.to === target);
    if (!action) {
      setTaskActionMsg(
        `No direct move from ${COLUMN_LABELS[status] ?? status} to ${COLUMN_LABELS[target] ?? target} — open the task to choose a destination.`,
      );
      return;
    }
    setMoveBusy(true);
    void runKanbanMoveAction(selectedProject.id, task.id, action.action)
      .then(() => reloadBoard())
      .then(() => {
        setTaskActionMsg(`Moved to ${COLUMN_LABELS[target] ?? target}.`);
        requestAnimationFrame(() => {
          document.querySelector<HTMLElement>(`[data-kanban-task-title="${CSS.escape(task.id)}"]`)?.focus();
        });
      })
      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Move failed"))
      .finally(() => setMoveBusy(false));
  };

  const handleBatch = (action: "complete" | "archive") => {
    if (!selectedProject || batchBusy || selectedTaskIds.length === 0) return;
    setBatchBusy(true);
    void api
      .batchKanbanTasks(selectedProject.id, { action, taskIds: selectedTaskIds })
      .then(() => reloadBoard())
      .then(() => {
        setTaskActionMsg(
          action === "complete"
            ? `Completed ${selectedTaskIds.length} task(s).`
            : `Archived ${selectedTaskIds.length} task(s).`,
        );
        setSelectedTaskIds([]);
        setPendingBatchAction(null);
      })
      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Batch action failed"))
      .finally(() => setBatchBusy(false));
  };

  const handleLoadDiagnostics = () => {
    if (!selectedProject) return;
    setDiagnosticsOpen((v) => !v);
    if (diagnostics) return;
    void api
      .getKanbanDiagnostics(selectedProject.id)
      .then((d) => setDiagnostics(d))
      .catch((e) => setDiagnostics({ raw: e instanceof Error ? e.message : "Could not load diagnostics." }));
  };

  const closeTaskDialog = () => {
    const taskId = activeTask?.id;
    setActiveTask(null);
    if (taskId) {
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>(`[data-kanban-task-title="${CSS.escape(taskId)}"]`)?.focus();
      });
    }
  };

  const handleRepairBoard = () => {
    if (!selectedProject || boardBusy) return;
    setBoardBusy(true);
    void api
      .repairKanbanBoard(selectedProject.id)
      .then((r) => setTaskActionMsg(`Board repair: ${JSON.stringify(r).slice(0, 300)}`))
      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Repair failed"))
      .finally(() => setBoardBusy(false));
  };

  const handleGcBoard = () => {
    if (!selectedProject || boardBusy) return;
    setBoardBusy(true);
    void api
      .gcKanbanBoard(selectedProject.id)
      .then((r) => setTaskActionMsg(`Board GC: ${JSON.stringify(r).slice(0, 300)}`))
      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "GC failed"))
      .finally(() => setBoardBusy(false));
  };

  const handleDispatch = () => {
    if (!selectedProject || boardBusy) return;
    setBoardBusy(true);
    void api
      .dispatchKanbanBoard(selectedProject.id, { dryRun: dispatchDryRun })
      .then((r) => {
        setDispatchOutput(JSON.stringify(r, null, 2));
        // Dispatch output above is the evidence; a failed board refresh
        // must not overwrite it (the board Retry banner covers recovery).
        return reloadBoard().catch(() => undefined);
      })
      .catch((e) => setDispatchOutput(e instanceof Error ? e.message : "Dispatch failed"))
      .finally(() => setBoardBusy(false));
  };

  const handleCreateBoard = () => {
    if (!selectedProject || boardCreating) return;
    const slug = newBoardSlug.trim();
    if (!slug) return;
    setBoardCreating(true);
    void api
      .createKanbanBoard(selectedProject.id, {
        slug,
        ...(newBoardName.trim() ? { name: newBoardName.trim() } : {}),
      })
      .then(() => api.patchProject(selectedProject.id, { hermesKanbanBoard: slug }))
      .then(() => {
        setNewBoardSlug("");
        setNewBoardName("");
        onProjectsChanged?.();
        setTaskActionMsg(`Board "${slug}" created and bound to ${selectedProject.name}.`);
      })
      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Could not create the board."))
      .finally(() => setBoardCreating(false));
  };

  const handleImportBoard = () => {
    if (!selectedProject || boardImporting) return;
    const path = boardImportPath.trim();
    if (!path) return;
    setBoardImporting(true);
    void api
      .importKanbanBoard(selectedProject.id, path, boardImportSlug.trim() || undefined)
      .then(() => {
        setBoardImportPath("");
        setBoardImportSlug("");
        onProjectsChanged?.();
        setTaskActionMsg(`Board imported from ${path}.`);
        return reloadBoard();
      })
      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Could not import the board."))
      .finally(() => setBoardImporting(false));
  };

  if (!selectedProject) {
    return (
      <div className={styles.page}>
        <PageHeader
          eyebrow="Workspace"
          title="Kanban"
          titleAccent="Kanban"
          subtitle="Each project bound to its own Hermes board."
        />
        <div className={styles.noticeBanner} role="status">
          <Caption1>No projects yet. Import or create a project in Projects to see its board.</Caption1>
          <div>
            <Button appearance="subtle" size="small" className={styles.target44} onClick={onOpenProjects}>
              Open Projects
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Workspace"
        title="Kanban"
        titleAccent="Kanban"
        subtitle="Each project bound to its own Hermes board. Switch projects to see their board."
        actions={
          <Dropdown
            aria-label="Kanban project"
            value={selectedProject?.name ?? ""}
            selectedOptions={selectedProject ? [selectedProject.id] : []}
            onOptionSelect={(_ev, data) => setSelectedId(String(data.optionValue ?? "") || null)}
            placeholder="Select a project"
            style={{ minWidth: "min(220px, 100%)", maxWidth: "100%", minHeight: "44px" }}
          >
            {projects.map((p) => (
              <Option key={p.id} value={p.id} text={p.name}>
                {p.name}
              </Option>
            ))}
          </Dropdown>
        }
      />
      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        {loadError && (
          <div className={styles.errorBanner} role="alert">
            <Text size={200} weight="semibold" style={{ color: tokens.colorPaletteRedForeground1 }}>
              Couldn’t load this board
            </Text>
            <Caption1 style={{ color: tokens.colorPaletteRedForeground1 }}>{loadError}</Caption1>
            <div>
              <Button
                size="small"
                className={styles.target44}
                onClick={() =>
                  void api
                    .getProjectKanban(selectedProject.id)
                    .then((res) => {
                      applyForProject(selectedProject.id, () => setTasks(res.tasks));
                      setLoadError(null);
                    })
                    .catch((e) => setLoadError(e instanceof Error ? e.message : "Could not load the Kanban board."))
                }
              >
                Retry
              </Button>
            </div>
          </div>
        )}
        {taskActionMsg && (
          <div className={styles.noticeBanner} role="status">
            <Caption1>{taskActionMsg}</Caption1>
          </div>
        )}
        {!selectedProject.hermesKanbanBoard ? (
          <div className={styles.noticeBanner} role="status">
            <Caption1>
              No Kanban board is bound to {selectedProject.name} yet, so there is no board to show for it. Bind one in
              Settings, or with{" "}
              <code>
                hermes project bind-board {selectedProject.hermesProjectSlug ?? selectedProject.slug} &lt;board&gt;
              </code>
              .
            </Caption1>
            <div>
              <Button appearance="subtle" size="small" className={styles.target44} onClick={onOpenProjects}>
                Open Projects
              </Button>
            </div>
            {canManageBoard && (
              <>
                <div
                  style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "8px", alignItems: "flex-end" }}
                >
                  <div>
                    <label htmlFor="kb-new-board-slug" className={styles.fieldLabel}>
                      New board slug
                    </label>
                    <Input
                      id="kb-new-board-slug"
                      style={{ width: "100%", minHeight: "44px" }}
                      aria-label="New board slug"
                      placeholder="e.g. hanterill"
                      value={newBoardSlug}
                      onChange={(_ev, d) => setNewBoardSlug(d.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="kb-board-display-name" className={styles.fieldLabel}>
                      Display name (optional)
                    </label>
                    <Input
                      id="kb-board-display-name"
                      style={{ width: "100%", minHeight: "44px" }}
                      aria-label="New board display name"
                      placeholder="Hanterill"
                      value={newBoardName}
                      onChange={(_ev, d) => setNewBoardName(d.value)}
                    />
                  </div>
                  <Button
                    appearance="primary"
                    size="small"
                    className={styles.target44}
                    disabled={boardCreating || !newBoardSlug.trim()}
                    onClick={handleCreateBoard}
                  >
                    {boardCreating ? "Creating…" : "Create board & bind"}
                  </Button>
                </div>
                <div
                  style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "8px", alignItems: "flex-end" }}
                >
                  <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                    <label htmlFor="kb-import-path" className={styles.fieldLabel}>
                      Import path
                    </label>
                    <Input
                      id="kb-import-path"
                      style={{ width: "100%", minHeight: "44px" }}
                      aria-label="Import board path"
                      placeholder="Import board path"
                      value={boardImportPath}
                      onChange={(_ev, d) => setBoardImportPath(d.value)}
                    />
                  </div>
                  <div style={{ flex: "1 1 160px", minWidth: 0 }}>
                    <label htmlFor="kb-import-slug" className={styles.fieldLabel}>
                      Import slug (optional)
                    </label>
                    <Input
                      id="kb-import-slug"
                      style={{ width: "100%", minHeight: "44px" }}
                      aria-label="Import board slug (optional)"
                      placeholder="Import slug (optional)"
                      value={boardImportSlug}
                      onChange={(_ev, d) => setBoardImportSlug(d.value)}
                    />
                  </div>
                  <Button
                    appearance="primary"
                    size="small"
                    className={styles.target44}
                    disabled={boardImporting || !boardImportPath.trim()}
                    onClick={handleImportBoard}
                  >
                    {boardImporting ? "Importing…" : "Import board"}
                  </Button>
                </div>
              </>
            )}
          </div>
        ) : !boardLoaded ? (
          <div
            role="status"
            aria-label="Loading Kanban board"
            style={{ display: "flex", flexDirection: "column", gap: "8px" }}
          >
            {[0, 1, 2].map((n) => (
              <Skeleton key={`kanban-board-skeleton-${n}`} aria-hidden="true">
                <SkeletonItem style={{ height: "44px", width: "100%" }} />
              </Skeleton>
            ))}
            <Caption1 className={styles.subtle}>Loading this board…</Caption1>
          </div>
        ) : (
          <>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
              <Caption1 className={`${styles.subtle} ${styles.tabular}`}>
                {filtering
                  ? `${visibleTasks.length} of ${tasks.length} tasks match`
                  : `${tasks.length} task${tasks.length === 1 ? "" : "s"} on this board`}
              </Caption1>
              <Input
                style={{ flex: "1 1 260px", minWidth: 0, minHeight: "44px" }}
                placeholder="Search tasks…"
                aria-label="Search Kanban tasks"
                value={taskSearch}
                onChange={(_ev, d) => setTaskSearch(d.value)}
              />
              <Dropdown
                aria-label="Filter tasks by assignee"
                placeholder="All assignees"
                value={assigneeFilter ? agentDisplayName(assigneeFilter) : ""}
                selectedOptions={assigneeFilter ? [assigneeFilter] : []}
                onOptionSelect={(_ev, data) =>
                  setAssigneeFilter(String(data.optionValue ?? "") === "__all__" ? "" : String(data.optionValue ?? ""))
                }
                style={{ flex: "1 1 220px", minWidth: 0, minHeight: "44px" }}
              >
                <Option value="__all__" text="All assignees">
                  All assignees
                </Option>
                {agentOptions.map((a) => (
                  <Option key={a.slug} value={a.slug} text={a.displayName}>
                    {a.displayName}
                  </Option>
                ))}
              </Dropdown>
              {filtering && (
                <Button
                  appearance="subtle"
                  size="small"
                  className={styles.target44}
                  aria-label="Clear search and assignee filter"
                  onClick={() => {
                    setTaskSearch("");
                    setAssigneeFilter("");
                  }}
                >
                  Clear filters
                </Button>
              )}
              {assigneesFailed && (
                <>
                  <Caption1 role="alert" style={{ color: tokens.colorPaletteRedForeground1 }}>
                    Agent list unavailable — the assignee filter may be incomplete. Board tasks still show.
                  </Caption1>
                  <Button
                    appearance="outline"
                    size="small"
                    className={styles.target44}
                    style={{ flexShrink: 0 }}
                    onClick={() => setAssigneesRetry((n) => n + 1)}
                  >
                    Retry agent list
                  </Button>
                </>
              )}
            </div>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
              <Button
                appearance="outline"
                size="small"
                className={styles.target44}
                icon={boardToolsOpen ? <ChevronDownRegular /> : <ChevronRightRegular />}
                aria-expanded={boardToolsOpen}
                onClick={() => setBoardToolsOpen((v) => !v)}
              >
                {boardToolsOpen ? "Hide board tools" : "Board tools"}
              </Button>
            </div>
            {boardToolsOpen && (
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                <Button
                  appearance="outline"
                  size="small"
                  className={styles.taskActionButton}
                  aria-expanded={diagnosticsOpen}
                  onClick={handleLoadDiagnostics}
                >
                  {diagnosticsOpen ? "Hide diagnostics" : "Diagnostics"}
                </Button>
                <Button
                  appearance="outline"
                  size="small"
                  className={styles.taskActionButton}
                  onClick={() => {
                    setDispatchOutput(null);
                    setDispatchOpen(true);
                  }}
                >
                  Dispatch workers
                </Button>
                {canManageBoard && (
                  <>
                    <Button
                      appearance="outline"
                      size="small"
                      className={styles.taskActionButton}
                      disabled={boardBusy}
                      onClick={handleRepairBoard}
                    >
                      Repair board
                    </Button>
                    <Button
                      appearance="outline"
                      size="small"
                      className={styles.taskActionButton}
                      disabled={boardBusy}
                      onClick={handleGcBoard}
                    >
                      Run GC
                    </Button>
                    <Button
                      appearance="outline"
                      size="small"
                      className={styles.taskActionButton}
                      aria-expanded={renameOpen}
                      onClick={() => {
                        setRenameValue("");
                        setRenameOpen((v) => !v);
                      }}
                    >
                      Rename board
                    </Button>
                    {archiveBoardConfirming ? (
                      <>
                        <Caption1>Archive this board? It stays recoverable in Hermes.</Caption1>
                        <Button
                          appearance="primary"
                          size="small"
                          className={styles.taskActionButton}
                          disabled={boardBusy}
                          onClick={() => {
                            if (!selectedProject.hermesKanbanBoard) return;
                            setBoardBusy(true);
                            void api
                              .archiveKanbanBoard(selectedProject.id, selectedProject.hermesKanbanBoard)
                              .then(() => {
                                setArchiveBoardConfirming(false);
                                setTaskActionMsg(`Board "${selectedProject.hermesKanbanBoard}" archived.`);
                              })
                              .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Archive board failed"))
                              .finally(() => setBoardBusy(false));
                          }}
                        >
                          Confirm archive
                        </Button>
                        <Button
                          appearance="subtle"
                          size="small"
                          className={styles.taskActionButton}
                          onClick={() => setArchiveBoardConfirming(false)}
                        >
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <Button
                        appearance="outline"
                        color="danger"
                        size="small"
                        className={styles.taskActionButton}
                        onClick={() => setArchiveBoardConfirming(true)}
                      >
                        Archive board
                      </Button>
                    )}
                  </>
                )}
              </div>
            )}
            {renameOpen && canManageBoard && (
              <>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "flex-end" }}>
                  <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                    <label htmlFor="kb-rename-value" className={styles.fieldLabel}>
                      New display name
                    </label>
                    <Input
                      id="kb-rename-value"
                      style={{ width: "100%", minHeight: "44px" }}
                      aria-label="Board display name"
                      placeholder="Board display name"
                      value={renameValue}
                      onChange={(_ev, d) => setRenameValue(d.value)}
                    />
                  </div>
                  <Button
                    appearance="primary"
                    size="small"
                    className={styles.target44}
                    disabled={boardBusy || !renameValue.trim() || !selectedProject.hermesKanbanBoard}
                    onClick={() => {
                      const slug = selectedProject.hermesKanbanBoard;
                      if (!slug) return;
                      setBoardBusy(true);
                      void api
                        .renameKanbanBoard(selectedProject.id, slug, renameValue.trim())
                        .then(() => {
                          setRenameOpen(false);
                          setTaskActionMsg(`Board renamed to ${renameValue.trim()}.`);
                          onProjectsChanged?.();
                        })
                        .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Rename failed"))
                        .finally(() => setBoardBusy(false));
                    }}
                  >
                    Save name
                  </Button>
                </div>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "flex-end" }}>
                  <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                    <label htmlFor="kb-default-workdir" className={styles.fieldLabel}>
                      Default workdir
                    </label>
                    <Input
                      id="kb-default-workdir"
                      style={{ width: "100%", minHeight: "44px" }}
                      aria-label="Board default workdir"
                      placeholder="Default workdir"
                      value={workdirValue}
                      onChange={(_ev, d) => setWorkdirValue(d.value)}
                    />
                  </div>
                  <Button
                    appearance="primary"
                    size="small"
                    className={styles.target44}
                    disabled={boardBusy || !selectedProject.hermesKanbanBoard}
                    onClick={() => {
                      const slug = selectedProject.hermesKanbanBoard;
                      if (!slug || boardBusy) return;
                      setBoardBusy(true);
                      void api
                        .setKanbanBoardWorkdir(selectedProject.id, slug, workdirValue.trim() || undefined)
                        .then(() => setTaskActionMsg(`Default workdir updated.`))
                        .catch((e) =>
                          setTaskActionMsg(e instanceof Error ? e.message : "Could not update default workdir."),
                        )
                        .finally(() => setBoardBusy(false));
                    }}
                  >
                    Save workdir
                  </Button>
                </div>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "flex-end" }}>
                  <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                    <label htmlFor="kb-export-path" className={styles.fieldLabel}>
                      Export path
                    </label>
                    <Input
                      id="kb-export-path"
                      style={{ width: "100%", minHeight: "44px" }}
                      aria-label="Export path"
                      placeholder="Export path"
                      value={exportPath}
                      onChange={(_ev, d) => setExportPath(d.value)}
                    />
                  </div>
                  <Button
                    appearance="outline"
                    size="small"
                    className={styles.taskActionButton}
                    disabled={boardBusy || !exportPath.trim() || !selectedProject.hermesKanbanBoard}
                    onClick={() => {
                      const slug = selectedProject.hermesKanbanBoard;
                      const path = exportPath.trim();
                      if (!slug || !path || boardBusy) return;
                      setBoardBusy(true);
                      void api
                        .exportKanbanBoard(selectedProject.id, slug, path)
                        .then(() => setTaskActionMsg(`Board exported to ${path}.`))
                        .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Export board failed"))
                        .finally(() => setBoardBusy(false));
                    }}
                  >
                    Export board
                  </Button>
                </div>
              </>
            )}
            {diagnosticsOpen && (
              <div className={styles.noticeBanner} role="status">
                <Text size={200} weight="semibold">
                  Board diagnostics
                </Text>
                {Array.isArray(diagnostics) && diagnostics.length === 0 && (
                  <Caption1 className={styles.subtle}> No active diagnostics — this board looks healthy.</Caption1>
                )}
                {Array.isArray(diagnostics) ? (
                  diagnostics.map((entry) => {
                    const e = entry as {
                      task_id?: string;
                      title?: string;
                      status?: string;
                      diagnostics?: Array<{ severity?: string; title?: string; detail?: string }>;
                    };
                    return (
                      <div key={e.task_id ?? e.title ?? "diag"} style={{ marginTop: "6px" }}>
                        {e.task_id && (
                          <Button
                            appearance="subtle"
                            size="small"
                            className={styles.taskActionButton}
                            onClick={() => openTaskById(e.task_id ?? "")}
                          >
                            {e.title ?? e.task_id}
                          </Button>
                        )}
                        {(e.diagnostics ?? []).map((d) => (
                          <Caption1
                            key={`${d.severity ?? ""}:${d.title ?? ""}`}
                            className={styles.subtle}
                            style={{ display: "block" }}
                          >
                            [{d.severity ?? "warning"}] {d.title ?? ""} — {d.detail ?? ""}
                          </Caption1>
                        ))}
                      </div>
                    );
                  })
                ) : diagnostics === null ? (
                  <Caption1 className={styles.subtle}> Loading diagnostics…</Caption1>
                ) : (
                  // biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable output region must be keyboard-focusable to scroll
                  <section className={styles.diffPre} tabIndex={0} aria-label="Task diagnostics">
                    {JSON.stringify(diagnostics, null, 2)}
                  </section>
                )}
              </div>
            )}
            {selectedTaskIds.length > 0 && (
              <section
                className={styles.noticeBanner}
                aria-label="Batch actions"
                style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}
              >
                <Caption1 role="status">{selectedTaskIds.length} selected</Caption1>
                {pendingBatchAction !== null ? (
                  <>
                    <Caption1>
                      {pendingBatchAction === "archive" ? "Archive selected tasks?" : "Complete selected tasks?"}
                    </Caption1>
                    <Button
                      appearance="primary"
                      size="small"
                      className={styles.taskActionButton}
                      disabled={batchBusy}
                      onClick={() => handleBatch(pendingBatchAction === "archive" ? "archive" : "complete")}
                    >
                      {pendingBatchAction === "archive" ? "Confirm archive" : "Confirm complete"}
                    </Button>
                    <Button
                      appearance="subtle"
                      size="small"
                      className={styles.taskActionButton}
                      disabled={batchBusy}
                      onClick={() => setPendingBatchAction(null)}
                    >
                      Cancel
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      appearance="outline"
                      size="small"
                      className={styles.taskActionButton}
                      disabled={batchBusy}
                      onClick={() => {
                        setTaskActionMsg(null);
                        setPendingBatchAction("complete");
                      }}
                    >
                      Complete selected
                    </Button>
                    <Button
                      appearance="outline"
                      size="small"
                      className={styles.taskActionButton}
                      disabled={batchBusy}
                      onClick={() => {
                        setTaskActionMsg(null);
                        setPendingBatchAction("archive");
                      }}
                    >
                      Archive selected
                    </Button>
                    <Button
                      appearance="subtle"
                      size="small"
                      className={styles.taskActionButton}
                      disabled={batchBusy}
                      onClick={() => setSelectedTaskIds([])}
                    >
                      Clear selection
                    </Button>
                  </>
                )}
              </section>
            )}
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <Input
                style={{ flex: "1 1 220px", minWidth: 0, minHeight: "44px" }}
                disabled={!!loadError}
                placeholder="Add a task, e.g. Fix the login redirect"
                aria-label="New Kanban task title"
                value={newTaskTitle}
                onChange={(_ev, d) => setNewTaskTitle(d.value)}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter") {
                    ev.preventDefault();
                    handleCreateTask();
                  }
                }}
              />
              <Button
                appearance="primary"
                size="small"
                className={styles.target44}
                disabled={taskCreating || !newTaskTitle.trim() || !!loadError}
                onClick={handleCreateTask}
              >
                {taskCreating ? "Adding…" : "Add Task"}
              </Button>
              <Button
                appearance="outline"
                size="small"
                className={styles.target44}
                aria-expanded={createDetailsOpen}
                onClick={() => setCreateDetailsOpen((v) => !v)}
              >
                {createDetailsOpen ? "Hide details" : "Add details"}
              </Button>
              <Button
                appearance="outline"
                size="small"
                className={styles.target44}
                aria-expanded={swarmOpen}
                onClick={() => setSwarmOpen((v) => !v)}
              >
                {swarmOpen ? "Hide swarm options" : "Launch swarm"}
              </Button>
            </div>
            {createDetailsOpen && (
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                <Textarea
                  style={{ width: "100%" }}
                  disabled={!!loadError}
                  placeholder="Task details — acceptance criteria, context, links… (optional)"
                  aria-label="New Kanban task details"
                  rows={3}
                  value={newTaskBody}
                  onChange={(_ev, d) => setNewTaskBody(d.value)}
                />
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "flex-end" }}>
                  <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                    <label htmlFor="kb-new-assignee" className={styles.fieldLabel}>
                      Assign to
                    </label>
                    <Dropdown
                      id="kb-new-assignee"
                      aria-label="New task assignee"
                      disabled={!!loadError}
                      placeholder="Unassigned"
                      value={newTaskAssignee ? agentDisplayName(newTaskAssignee) : ""}
                      selectedOptions={newTaskAssignee ? [newTaskAssignee] : []}
                      onOptionSelect={(_ev, data) =>
                        setNewTaskAssignee(
                          String(data.optionValue ?? "") === "__none__" ? "" : String(data.optionValue ?? ""),
                        )
                      }
                      style={{ width: "100%", minHeight: "44px" }}
                    >
                      <Option value="__none__" text="Unassigned">
                        Unassigned
                      </Option>
                      {agentOptions.map((a) => (
                        <Option key={a.slug} value={a.slug} text={a.displayName}>
                          {a.displayName}
                        </Option>
                      ))}
                    </Dropdown>
                  </div>
                  <div style={{ flex: "0 1 180px", minWidth: 0 }}>
                    <label htmlFor="kb-new-priority" className={styles.fieldLabel}>
                      Priority
                    </label>
                    <Dropdown
                      id="kb-new-priority"
                      aria-label="New task priority"
                      disabled={!!loadError}
                      placeholder="Not set"
                      value={
                        newTaskPriority === "10"
                          ? "High"
                          : newTaskPriority === "0"
                            ? "Normal"
                            : newTaskPriority === "-10"
                              ? "Low"
                              : ""
                      }
                      selectedOptions={newTaskPriority ? [newTaskPriority] : []}
                      onOptionSelect={(_ev, data) => setNewTaskPriority(String(data.optionValue ?? ""))}
                      style={{ width: "100%", minHeight: "44px" }}
                    >
                      <Option value="10" text="High">
                        High
                      </Option>
                      <Option value="0" text="Normal">
                        Normal
                      </Option>
                      <Option value="-10" text="Low">
                        Low
                      </Option>
                    </Dropdown>
                  </div>
                  <Caption1 className={styles.subtle} style={{ flexBasis: "100%" }}>
                    Higher priority runs earlier.
                  </Caption1>
                </div>
                <div style={{ display: "flex", gap: "16px", flexWrap: "wrap", alignItems: "flex-end" }}>
                  <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                    <label htmlFor="kb-new-parents" className={styles.fieldLabel}>
                      Depends on (parents)
                    </label>
                    <Dropdown
                      id="kb-new-parents"
                      aria-label="New task parents"
                      disabled={!!loadError}
                      multiselect
                      placeholder="No dependencies"
                      value={newTaskParents.map((pid) => tasks.find((t) => t.id === pid)?.title ?? pid).join(", ")}
                      selectedOptions={newTaskParents}
                      onOptionSelect={(_ev, data) => setNewTaskParents([...data.selectedOptions].map(String))}
                      style={{ width: "100%", minHeight: "44px" }}
                    >
                      {tasks.map((t) => (
                        <Option key={t.id} value={t.id} text={t.title}>
                          {t.title}
                        </Option>
                      ))}
                    </Dropdown>
                  </div>
                  <div style={{ flex: "0 1 180px", minWidth: 0 }}>
                    <label htmlFor="kb-new-workspace" className={styles.fieldLabel}>
                      Workspace
                    </label>
                    <Dropdown
                      id="kb-new-workspace"
                      aria-label="New task workspace"
                      disabled={!!loadError}
                      placeholder="Board default"
                      value={
                        newTaskWorkspace === "scratch"
                          ? "Scratch"
                          : newTaskWorkspace === "worktree"
                            ? "Git worktree"
                            : ""
                      }
                      selectedOptions={newTaskWorkspace ? [newTaskWorkspace] : []}
                      onOptionSelect={(_ev, data) => setNewTaskWorkspace(String(data.optionValue ?? ""))}
                      style={{ width: "100%", minHeight: "44px" }}
                    >
                      <Option value="scratch" text="Scratch">
                        Scratch
                      </Option>
                      <Option value="worktree" text="Git worktree">
                        Git worktree
                      </Option>
                    </Dropdown>
                  </div>
                </div>
                <div style={{ display: "flex", gap: "16px", flexWrap: "wrap", alignItems: "center" }}>
                  <Checkbox
                    label="Park in triage (a specifier will flesh it out)"
                    checked={newTaskTriage}
                    disabled={!!loadError}
                    onChange={(_ev, d) => setNewTaskTriage(Boolean(d.checked))}
                  />
                  <Checkbox
                    label="Goal mode (judge-checked loop)"
                    checked={newTaskGoal}
                    disabled={!!loadError}
                    onChange={(_ev, d) => setNewTaskGoal(Boolean(d.checked))}
                  />
                  {newTaskGoal && (
                    <Input
                      style={{ width: "140px", minHeight: "44px" }}
                      disabled={!!loadError}
                      placeholder="Max turns"
                      aria-label="Goal max turns"
                      inputMode="numeric"
                      value={newTaskGoalTurns}
                      onChange={(_ev, d) => setNewTaskGoalTurns(d.value)}
                    />
                  )}
                </div>
              </div>
            )}
            {swarmOpen && (
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <Input
                  style={{ flex: "1 1 220px", minWidth: 0, minHeight: "44px" }}
                  disabled={!!loadError}
                  placeholder="Describe work for agents to split up…"
                  aria-label="Kanban Swarm goal"
                  value={swarmGoal}
                  onChange={(_ev, d) => setSwarmGoal(d.value)}
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter") {
                      ev.preventDefault();
                      handleLaunchSwarm();
                    }
                  }}
                />
                <Dropdown
                  style={{ minWidth: "180px", minHeight: "44px" }}
                  placeholder="Verifier profile (required)"
                  aria-label="Swarm verifier profile"
                  value={agentOptions.find((o) => o.slug === swarmVerifier)?.displayName ?? swarmVerifier}
                  selectedOptions={swarmVerifier ? [swarmVerifier] : []}
                  disabled={!!loadError}
                  onOptionSelect={(_ev, d) => setSwarmVerifier(d.optionValue ?? "")}
                >
                  {agentOptions.map((o) => (
                    <Option key={o.slug} value={o.slug} text={o.displayName}>
                      {o.displayName}
                    </Option>
                  ))}
                </Dropdown>
                <Dropdown
                  style={{ minWidth: "180px", minHeight: "44px" }}
                  placeholder="Synthesizer profile (required)"
                  aria-label="Swarm synthesizer profile"
                  value={agentOptions.find((o) => o.slug === swarmSynthesizer)?.displayName ?? swarmSynthesizer}
                  selectedOptions={swarmSynthesizer ? [swarmSynthesizer] : []}
                  disabled={!!loadError}
                  onOptionSelect={(_ev, d) => setSwarmSynthesizer(d.optionValue ?? "")}
                >
                  {agentOptions.map((o) => (
                    <Option key={o.slug} value={o.slug} text={o.displayName}>
                      {o.displayName}
                    </Option>
                  ))}
                </Dropdown>
                <Textarea
                  style={{ flex: "1 1 260px", minWidth: 0 }}
                  disabled={!!loadError}
                  placeholder="Optional workers, one per line: profile:Title[:skill1,skill2]"
                  aria-label="Kanban Swarm workers, one per line as profile colon Title"
                  value={swarmWorkersText}
                  onChange={(_ev, d) => setSwarmWorkersText(d.value)}
                />
                <Button
                  appearance="secondary"
                  size="small"
                  className={styles.target44}
                  disabled={swarmLaunching || !swarmGoal.trim() || !swarmVerifier || !swarmSynthesizer || !!loadError}
                  onClick={handleLaunchSwarm}
                >
                  Launch Swarm
                </Button>
              </div>
            )}
            {filtering && visibleTasks.length === 0 && tasks.length > 0 && (
              <div
                className={styles.noticeBanner}
                role="status"
                style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}
              >
                <Caption1>
                  No tasks match the current search and assignee filter. Clear the filters to see all {tasks.length}{" "}
                  task{tasks.length === 1 ? "" : "s"} again.
                </Caption1>
                <Button
                  appearance="outline"
                  size="small"
                  className={styles.target44}
                  style={{ flexShrink: 0 }}
                  aria-label="Clear search and assignee filter"
                  onClick={() => {
                    setTaskSearch("");
                    setAssigneeFilter("");
                  }}
                >
                  Clear filters
                </Button>
              </div>
            )}
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: horizontally scrollable columns region must be keyboard-focusable to scroll */}
            <section className={styles.columns} tabIndex={0} aria-label="Kanban columns">
              {statuses.map((st) => {
                const colTasks = visibleTasks.filter((t) => t.status === st);
                // Cap rendered cards per column (Done alone is 100+ cards);
                // expansion is an explicit user toggle, keeping it AT-safe.
                const COLUMN_CAP = 25;
                const columnExpanded = Boolean(expandedColumns[st]);
                const cappedTasks = columnExpanded ? colTasks : colTasks.slice(0, COLUMN_CAP);
                return (
                  <div key={st} className={styles.col} data-kanban-column={st}>
                    <h2 className={styles.colHeader}>
                      <Text weight="semibold" size={200}>
                        {columnLabels[st] ?? st}
                      </Text>
                      <Caption1 className={`${styles.subtle} ${styles.tabular}`}>{colTasks.length}</Caption1>
                      {colTasks.length > COLUMN_CAP && !columnExpanded && (
                        <Caption1 className={`${styles.subtle} ${styles.tabular}`}>{COLUMN_CAP} shown</Caption1>
                      )}
                    </h2>
                    {colTasks.length === 0 ? (
                      <div className={styles.colEmpty}>
                        <Caption1 className={styles.subtle}>
                          {filtering
                            ? "No tasks match the current filter in this column."
                            : (columnEmptyCopy[st] ?? "Nothing here yet.")}
                        </Caption1>
                      </div>
                    ) : (
                      <>
                        {cappedTasks.map((t) => {
                          const collapsed = cardCollapseOverrides[t.id] ?? t.title.length > 60;
                          const ariaTitle = t.title.length > 60 ? `${t.title.slice(0, 60)}…` : t.title;
                          return (
                            <div key={t.id} className={styles.taskRow}>
                              <div style={{ display: "flex", gap: "2px", alignItems: "flex-start" }}>
                                <Button
                                  size="small"
                                  appearance="subtle"
                                  className={styles.taskActionButton}
                                  icon={collapsed ? <ChevronRightRegular /> : <ChevronDownRegular />}
                                  aria-expanded={!collapsed}
                                  aria-label={collapsed ? `Expand task ${ariaTitle}` : `Collapse task ${ariaTitle}`}
                                  onClick={() => {
                                    setCardCollapseOverrides((prev) => ({ ...prev, [t.id]: !collapsed }));
                                  }}
                                />
                                <Checkbox
                                  aria-label={`Select task ${ariaTitle} for batch actions`}
                                  checked={selectedTaskIds.includes(t.id)}
                                  style={{ minWidth: "44px", minHeight: "44px" }}
                                  onChange={(_ev, d) => {
                                    setSelectedTaskIds((prev) =>
                                      d.checked ? [...prev, t.id] : prev.filter((id) => id !== t.id),
                                    );
                                    if (d.checked) setTaskActionMsg(null);
                                    if (!d.checked) setPendingBatchAction(null);
                                  }}
                                />
                                <button
                                  type="button"
                                  className={styles.taskTitleButton}
                                  title={t.title}
                                  data-kanban-task-title={t.id}
                                  aria-keyshortcuts="Control+ArrowLeft Control+ArrowRight"
                                  onKeyDown={(ev) => handleCardTitleKeyDown(ev, t, st)}
                                  onClick={() => {
                                    setActiveTask(t);
                                    setTaskAssignee(t.assignee ?? "");
                                    setTaskComment("");
                                    setTaskActionMsg(null);
                                  }}
                                >
                                  <Text
                                    size={200}
                                    weight="medium"
                                    className={collapsed ? styles.cardTitleClamp : undefined}
                                  >
                                    {t.title}
                                  </Text>
                                </button>
                              </div>
                              {!collapsed && t.assignee && (
                                <div>
                                  <Caption1 className={styles.subtle}>{agentDisplayName(t.assignee)}</Caption1>
                                </div>
                              )}
                              {!collapsed && t.status !== "done" && (
                                <div style={{ display: "flex", gap: "4px", marginTop: "4px" }}>
                                  <Button
                                    size="small"
                                    appearance="outline"
                                    className={styles.taskActionButton}
                                    aria-label={`Mark done: ${ariaTitle}`}
                                    disabled={transitioningTaskId === t.id}
                                    onClick={() => {
                                      if (transitioningTaskId) return;
                                      setTransitioningTaskId(t.id);
                                      void api
                                        .transitionKanbanTask(selectedProject.id, t.id, "complete")
                                        .then(() => api.getProjectKanban(selectedProject.id))
                                        .then((res) => applyForProject(selectedProject.id, () => setTasks(res.tasks)))
                                        .catch((e) =>
                                          setTaskActionMsg(
                                            e instanceof Error ? e.message : "Could not complete the task.",
                                          ),
                                        )
                                        .finally(() => setTransitioningTaskId(null));
                                    }}
                                  >
                                    Done
                                  </Button>
                                  <Button
                                    size="small"
                                    appearance="outline"
                                    className={styles.taskActionButton}
                                    aria-label={`Request review: ${ariaTitle}`}
                                    disabled={transitioningTaskId === t.id}
                                    onClick={() => {
                                      if (transitioningTaskId) return;
                                      setTransitioningTaskId(t.id);
                                      void api
                                        .transitionKanbanTask(selectedProject.id, t.id, "request-review")
                                        .then(() => api.getProjectKanban(selectedProject.id))
                                        .then((res) => applyForProject(selectedProject.id, () => setTasks(res.tasks)))
                                        .catch((e) =>
                                          setTaskActionMsg(
                                            e instanceof Error ? e.message : "Could not request review.",
                                          ),
                                        )
                                        .finally(() => setTransitioningTaskId(null));
                                    }}
                                  >
                                    Review
                                  </Button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                        {colTasks.length > COLUMN_CAP && (
                          <Button
                            appearance="subtle"
                            size="small"
                            className={styles.target44}
                            aria-expanded={columnExpanded}
                            aria-label={`${
                              columnExpanded ? "Show fewer tasks in" : "Show all tasks in"
                            } ${columnLabels[st] ?? st}`}
                            onClick={() => setExpandedColumns((prev) => ({ ...prev, [st]: !columnExpanded }))}
                          >
                            {columnExpanded
                              ? `Show less (${COLUMN_CAP} of ${colTasks.length})`
                              : `Show all ${colTasks.length} tasks (${COLUMN_CAP} shown)`}
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </section>
          </>
        )}
      </div>

      <Dialog
        open={Boolean(activeTask && selectedProject)}
        onOpenChange={(_ev, d) => {
          if (!d.open) closeTaskDialog();
        }}
      >
        <DialogSurface style={{ maxWidth: "560px", width: "92vw", maxHeight: "calc(100dvh - 32px)" }}>
          <DialogBody>
            <DialogTitle style={{ overflowWrap: "anywhere" }}>{activeTask?.title}</DialogTitle>
            <DialogContent style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <Caption1 className={styles.subtle}>
                Status: {activeTask?.status} · Task ID: {activeTask?.id}
              </Caption1>
              {(showBodyText || showResultText || showLatestSummary) && (
                <div>
                  {showResultText && (
                    <div>
                      <Caption1 className={styles.fieldLabel}>Result</Caption1>
                      <Text size={200} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                        {showResultText}
                      </Text>
                    </div>
                  )}
                  {showLatestSummary && !showResultText && (
                    <div>
                      <Caption1 className={styles.fieldLabel}>Latest summary</Caption1>
                      <Text size={200} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                        {showLatestSummary}
                      </Text>
                    </div>
                  )}
                </div>
              )}
              {(showParents.length > 0 || showChildren.length > 0) && (
                <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                  {showParents.length > 0 && (
                    <Caption1 className={styles.subtle}>
                      Depends on:{" "}
                      {showParents.map((pid, i) => (
                        <span key={pid}>
                          {i > 0 && ", "}
                          <button
                            type="button"
                            className={styles.taskTitleButton}
                            style={{ display: "inline", minHeight: "44px", padding: "0 2px" }}
                            onClick={() => openTaskById(pid)}
                          >
                            {tasks.find((t) => t.id === pid)?.title ?? pid}
                          </button>
                        </span>
                      ))}
                    </Caption1>
                  )}
                  {showChildren.length > 0 && (
                    <Caption1 className={styles.subtle}>
                      Unlocks:{" "}
                      {showChildren.map((cid, i) => (
                        <span key={cid}>
                          {i > 0 && ", "}
                          <button
                            type="button"
                            className={styles.taskTitleButton}
                            style={{ display: "inline", minHeight: "44px", padding: "0 2px" }}
                            onClick={() => openTaskById(cid)}
                          >
                            {tasks.find((t) => t.id === cid)?.title ?? cid}
                          </button>
                        </span>
                      ))}
                    </Caption1>
                  )}
                </div>
              )}
              {showComments.length > 0 && (
                <div>
                  <Caption1 className={styles.fieldLabel}>Comments ({showComments.length})</Caption1>
                  {showComments.map((c) => (
                    <div
                      key={`${String(c.author ?? c.profile ?? c.by ?? "unknown")}:${String(c.created_at ?? "")}:${String(c.body ?? c.text ?? "").slice(0, 40)}`}
                      style={{ marginTop: "4px" }}
                    >
                      <Caption1 className={styles.subtle}>
                        {String(c.author ?? c.profile ?? c.by ?? "unknown")}
                        {typeof c.created_at === "number" ? ` · ${new Date(c.created_at * 1000).toLocaleString()}` : ""}
                      </Caption1>
                      <Text size={200} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", display: "block" }}>
                        {String(c.body ?? c.text ?? c.content ?? "")}
                      </Text>
                    </div>
                  ))}
                </div>
              )}
              <div>
                <label htmlFor="kb-edit-title" className={styles.fieldLabel}>
                  Title
                </label>
                <Input
                  id="kb-edit-title"
                  style={{ width: "100%", minHeight: "44px" }}
                  aria-label="Task title"
                  placeholder="Task title"
                  value={taskEditTitle}
                  onChange={(_ev, d) => setTaskEditTitle(d.value)}
                />
              </div>
              <div>
                <label htmlFor="kb-edit-body" className={styles.fieldLabel}>
                  Body
                </label>
                <Textarea
                  id="kb-edit-body"
                  style={{ width: "100%" }}
                  aria-label="Task body"
                  placeholder="Task body"
                  value={taskEditBody}
                  onChange={(_ev, d) => setTaskEditBody(d.value)}
                />
              </div>
              {showTaskPriority && (
                <div>
                  <label htmlFor="kb-edit-priority" className={styles.fieldLabel}>
                    Priority
                  </label>
                  <Input
                    id="kb-edit-priority"
                    style={{ width: "100%", minHeight: "44px" }}
                    aria-label="Task priority"
                    placeholder="Task priority"
                    value={taskEditPriority}
                    onChange={(_ev, d) => setTaskEditPriority(d.value)}
                  />
                </div>
              )}
              {activeTask?.status === "done" && (
                <>
                  <div>
                    <label htmlFor="kb-task-result" className={styles.fieldLabel}>
                      Result (backfill for a completed task)
                    </label>
                    <Textarea
                      id="kb-task-result"
                      style={{ width: "100%" }}
                      aria-label="Task result"
                      placeholder="Result text"
                      value={editResult}
                      onChange={(_ev, d) => setEditResult(d.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="kb-task-summary" className={styles.fieldLabel}>
                      Summary (structured handoff)
                    </label>
                    <Textarea
                      id="kb-task-summary"
                      style={{ width: "100%" }}
                      aria-label="Task summary"
                      placeholder="Handoff summary for downstream tasks"
                      value={editSummary}
                      onChange={(_ev, d) => setEditSummary(d.value)}
                    />
                  </div>
                </>
              )}
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <Button
                  size="small"
                  appearance="primary"
                  className={styles.target44}
                  disabled={drawerSaving || !taskEditTitle.trim() || !activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject || drawerSaving || !taskEditTitle.trim()) return;
                    setDrawerSaving(true);
                    void api
                      .editKanbanTask(selectedProject.id, activeTask.id, {
                        title: taskEditTitle.trim(),
                        body: taskEditBody,
                        ...(showTaskPriority && taskEditPriority.trim() && Number.isFinite(Number(taskEditPriority))
                          ? { priority: Number(taskEditPriority) }
                          : {}),
                        ...(activeTask.status === "done" && editResult.trim() ? { result: editResult } : {}),
                        ...(activeTask.status === "done" && editSummary.trim() ? { summary: editSummary } : {}),
                      })
                      .then(() => api.getProjectKanban(selectedProject.id))
                      .then((res) => {
                        applyForProject(selectedProject.id, () => {
                          setTasks(res.tasks);
                          const updated = res.tasks.find((t) => t.id === activeTask.id);
                          if (updated) setActiveTask(updated);
                        });
                        setTaskActionMsg("Task updated.");
                      })
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Could not update this task."))
                      .finally(() => setDrawerSaving(false));
                  }}
                >
                  Save changes
                </Button>
              </div>
              {(MOVE_ACTIONS[activeTask?.status ?? ""] ?? []).length > 0 && (
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "flex-end" }}>
                  <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                    <label htmlFor="kb-move-to" className={styles.fieldLabel}>
                      Move to
                    </label>
                    <Dropdown
                      id="kb-move-to"
                      aria-label="Move task to status"
                      placeholder="Move to…"
                      disabled={moveBusy}
                      onOptionSelect={(_ev, data) => {
                        const dest = (MOVE_ACTIONS[activeTask?.status ?? ""] ?? []).find(
                          (m) => m.action === String(data.optionValue ?? ""),
                        );
                        if (dest) executeMove(dest.action, dest.label);
                      }}
                      style={{ width: "100%", minHeight: "44px" }}
                    >
                      {(MOVE_ACTIONS[activeTask?.status ?? ""] ?? []).map((m) => (
                        <Option key={`${m.action}-${m.to}`} value={m.action} text={m.label}>
                          {m.label}
                        </Option>
                      ))}
                    </Dropdown>
                  </div>
                  {moveBusy && (
                    <Caption1 className={styles.subtle} role="status">
                      Moving…
                    </Caption1>
                  )}
                </div>
              )}
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 160px", minWidth: 0 }}>
                  <Dropdown
                    aria-label="Assignee agent"
                    placeholder="Select an agent"
                    value={taskAssignee ? agentDisplayName(taskAssignee) : ""}
                    selectedOptions={taskAssignee ? [taskAssignee] : []}
                    onOptionSelect={(_ev, data) => setTaskAssignee(String(data.optionValue ?? ""))}
                    style={{ width: "100%", minWidth: 0, maxWidth: "100%", minHeight: "44px" }}
                  >
                    {taskAssignee && !agentOptions.some((a) => a.slug === taskAssignee) && (
                      <Option value={taskAssignee} text={taskAssignee}>
                        {taskAssignee}
                      </Option>
                    )}
                    {agentOptions.map((a) => (
                      <Option key={a.slug} value={a.slug} text={a.displayName}>
                        {a.displayName}
                      </Option>
                    ))}
                  </Dropdown>
                </div>
                <Checkbox
                  label="Reclaim current claim"
                  aria-label="Reclaim current claim"
                  checked={reclaimChecked}
                  onChange={(_ev, d) => setReclaimChecked(Boolean(d.checked))}
                />
                <Button
                  size="small"
                  appearance="secondary"
                  className={styles.target44}
                  disabled={drawerSaving || !taskAssignee.trim() || !activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject || drawerSaving) return;
                    setDrawerSaving(true);
                    void api
                      .assignKanbanTask(selectedProject.id, activeTask.id, taskAssignee.trim())
                      .then(() => {
                        setTaskActionMsg(`Assigned to ${agentDisplayName(taskAssignee.trim())}.`);
                        return api.getProjectKanban(selectedProject.id);
                      })
                      .then((res) => applyForProject(selectedProject.id, () => setTasks(res.tasks)))
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Assign failed"))
                      .finally(() => setDrawerSaving(false));
                  }}
                >
                  Assign
                </Button>
                <Button
                  appearance="outline"
                  size="small"
                  className={styles.target44}
                  disabled={drawerSaving || !taskAssignee.trim() || !activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject || drawerSaving) return;
                    setDrawerSaving(true);
                    void api
                      .reassignKanbanTask(selectedProject.id, activeTask.id, {
                        assignee: taskAssignee,
                        reclaim: reclaimChecked || undefined,
                        reason: undefined,
                      })
                      .then(() => {
                        setTaskActionMsg(`Reassigned to ${agentDisplayName(taskAssignee.trim())}.`);
                        setReclaimChecked(false);
                        return api.getProjectKanban(selectedProject.id);
                      })
                      .then((res) => applyForProject(selectedProject.id, () => setTasks(res.tasks)))
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Reassign failed"))
                      .finally(() => setDrawerSaving(false));
                  }}
                >
                  Reassign
                </Button>
              </div>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <Input
                  style={{ flex: "1 1 160px", minWidth: 0, minHeight: "44px" }}
                  aria-label="Task comment"
                  placeholder="Add a comment to this task..."
                  value={taskComment}
                  onChange={(_ev, d) => setTaskComment(d.value)}
                />
                <Button
                  size="small"
                  appearance="secondary"
                  className={styles.target44}
                  disabled={drawerSaving || !taskComment.trim() || !activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject || drawerSaving) return;
                    setDrawerSaving(true);
                    void api
                      .commentKanbanTask(selectedProject.id, activeTask.id, taskComment.trim())
                      .then(() => {
                        setTaskComment("");
                        setTaskActionMsg("Comment posted.");
                      })
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Comment failed"))
                      .finally(() => setDrawerSaving(false));
                  }}
                >
                  Comment
                </Button>
              </div>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <Button
                  size="small"
                  className={styles.taskActionButton}
                  appearance="outline"
                  onClick={() => {
                    if (!activeTask || !selectedProject) return;
                    void api
                      .decomposeKanbanTask(selectedProject.id, activeTask.id)
                      .then(() => {
                        setTaskActionMsg("Decomposed into subtasks.");
                        return api.getProjectKanban(selectedProject.id);
                      })
                      .then((res) => applyForProject(selectedProject.id, () => setTasks(res.tasks)))
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Decompose failed"));
                  }}
                >
                  Decompose Subtasks
                </Button>
              </div>
              <Caption1 className={styles.subtle}>Review actions</Caption1>
              <Input
                style={{ flex: "1 1 160px", minWidth: 0, minHeight: "44px" }}
                aria-label="Review reason"
                placeholder="Reason for request-changes / schedule / reopen..."
                value={reviewReason}
                onChange={(_ev, d) => setReviewReason(d.value)}
              />
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                {activeTask?.status === "running" && (
                  <Button
                    size="small"
                    appearance="outline"
                    className={styles.taskActionButton}
                    disabled={drawerSaving || !activeTask || !selectedProject}
                    onClick={() => {
                      if (!activeTask || !selectedProject || drawerSaving) return;
                      setDrawerSaving(true);
                      void api
                        .reclaimKanbanTask(selectedProject.id, activeTask.id, reviewReason.trim() || undefined)
                        .then(() => reloadBoard())
                        .then(() => setTaskActionMsg("Claim released — task returned to the queue."))
                        .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Reclaim failed"))
                        .finally(() => setDrawerSaving(false));
                    }}
                  >
                    Reclaim (release claim)
                  </Button>
                )}
                {activeTask?.status === "blocked" ? (
                  <Button
                    size="small"
                    appearance="outline"
                    className={styles.taskActionButton}
                    disabled={drawerSaving || !activeTask || !selectedProject}
                    onClick={() => {
                      if (!activeTask || !selectedProject || drawerSaving) return;
                      setDrawerSaving(true);
                      void api
                        .transitionKanbanTask(selectedProject.id, activeTask.id, "unblock")
                        .then(() => api.getProjectKanban(selectedProject.id))
                        .then((res) => {
                          applyForProject(selectedProject.id, () => setTasks(res.tasks));
                          const fresh = res.tasks.find((t) => t.id === activeTask.id);
                          if (fresh) setActiveTask(fresh);
                          setTaskActionMsg("Task unblocked.");
                        })
                        .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Unblock failed"))
                        .finally(() => setDrawerSaving(false));
                    }}
                  >
                    Unblock
                  </Button>
                ) : (
                  <Button
                    size="small"
                    appearance="outline"
                    className={styles.taskActionButton}
                    disabled={drawerSaving || !activeTask || !selectedProject}
                    onClick={() => {
                      if (!activeTask || !selectedProject || drawerSaving) return;
                      setDrawerSaving(true);
                      void api
                        .transitionKanbanTask(selectedProject.id, activeTask.id, "block")
                        .then(() => api.getProjectKanban(selectedProject.id))
                        .then((res) => {
                          applyForProject(selectedProject.id, () => setTasks(res.tasks));
                          const fresh = res.tasks.find((t) => t.id === activeTask.id);
                          if (fresh) setActiveTask(fresh);
                          setTaskActionMsg("Task blocked. It now sits in the Blocked column.");
                        })
                        .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Block failed"))
                        .finally(() => setDrawerSaving(false));
                    }}
                  >
                    Block
                  </Button>
                )}
                <Button
                  size="small"
                  appearance="outline"
                  className={styles.taskActionButton}
                  disabled={!reviewReason.trim() || !activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject) return;
                    void api
                      .kanbanTaskAction(selectedProject.id, activeTask.id, "request-changes", {
                        reason: reviewReason.trim(),
                      })
                      .then(() => api.getProjectKanban(selectedProject.id))
                      .then((res) => {
                        applyForProject(selectedProject.id, () => setTasks(res.tasks));
                        setTaskActionMsg("Changes requested from the implementer.");
                      })
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Request-changes failed"));
                  }}
                >
                  Request Changes
                </Button>
                <Button
                  size="small"
                  appearance="outline"
                  className={styles.taskActionButton}
                  disabled={!activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject) return;
                    void api
                      .kanbanTaskAction(
                        selectedProject.id,
                        activeTask.id,
                        "reopen-review",
                        reviewReason.trim() ? { reason: reviewReason.trim() } : {},
                      )
                      .then(() => api.getProjectKanban(selectedProject.id))
                      .then((res) => {
                        applyForProject(selectedProject.id, () => setTasks(res.tasks));
                        setTaskActionMsg("Review reopened.");
                      })
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Reopen-review failed"));
                  }}
                >
                  Reopen Review
                </Button>
                <Button
                  size="small"
                  appearance="outline"
                  className={styles.taskActionButton}
                  disabled={!activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject) return;
                    void api
                      .kanbanTaskAction(
                        selectedProject.id,
                        activeTask.id,
                        "schedule",
                        reviewReason.trim() ? { reason: reviewReason.trim() } : {},
                      )
                      .then(() => api.getProjectKanban(selectedProject.id))
                      .then((res) => {
                        applyForProject(selectedProject.id, () => setTasks(res.tasks));
                        setTaskActionMsg("Task scheduled.");
                      })
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Schedule failed"));
                  }}
                >
                  Schedule
                </Button>
                <Button
                  size="small"
                  appearance="outline"
                  className={styles.taskActionButton}
                  disabled={!activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject) return;
                    void api
                      .kanbanTaskAction(selectedProject.id, activeTask.id, "promote", {})
                      .then(() => api.getProjectKanban(selectedProject.id))
                      .then((res) => {
                        applyForProject(selectedProject.id, () => setTasks(res.tasks));
                        setTaskActionMsg("Task promoted to ready.");
                      })
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Promote failed"));
                  }}
                >
                  Promote
                </Button>
                <Button
                  size="small"
                  appearance="outline"
                  className={styles.taskActionButton}
                  disabled={!activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject) return;
                    void api
                      .specifyKanbanTask(selectedProject.id, activeTask.id)
                      .then((res) => setSpecOutput(res.output ?? ""))
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Specify failed"));
                  }}
                >
                  Specify
                </Button>
                <Button
                  size="small"
                  appearance="outline"
                  className={styles.taskActionButton}
                  disabled={!activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject) return;
                    void api
                      .kanbanTaskAction(selectedProject.id, activeTask.id, "claim", {})
                      .then((res) => setTaskActionMsg(`Claimed. ${res.output ?? ""}`.trim()))
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Claim failed"));
                  }}
                >
                  Claim
                </Button>
              </div>
              {specOutput !== null && (
                <Text size={200} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                  {specOutput || "(no specification output)"}
                </Text>
              )}
              <div>
                <Button
                  size="small"
                  appearance="subtle"
                  className={styles.taskActionButton}
                  disabled={!activeTask || !selectedProject || taskDetailBusy}
                  aria-expanded={taskDetailOpen}
                  onClick={() => {
                    if (!activeTask || !selectedProject) return;
                    const nextOpen = !taskDetailOpen;
                    setTaskDetailOpen(nextOpen);
                    if (nextOpen && !taskDetailText) {
                      setTaskDetailBusy(true);
                      void api
                        .getKanbanTaskDetail(selectedProject.id, activeTask.id)
                        .then((res) => setTaskDetailText(res.output ?? ""))
                        .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Could not load task details."))
                        .finally(() => setTaskDetailBusy(false));
                    }
                  }}
                >
                  {taskDetailOpen ? "Hide raw Hermes output" : "Show raw Hermes output"}
                </Button>
                {taskDetailOpen &&
                  (taskDetailBusy ? (
                    <Caption1 role="status" className={styles.subtle} style={{ display: "block", marginTop: "6px" }}>
                      Loading task details…
                    </Caption1>
                  ) : (
                    <>
                      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable detail region must be keyboard-focusable to scroll */}
                      <section className={styles.diffPre} tabIndex={0} aria-label="Task details">
                        {taskDetailText || "(no details returned)"}
                      </section>
                    </>
                  ))}
              </div>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <div style={{ flex: 1, minWidth: "140px" }}>
                  <Dropdown
                    aria-label="Parent task for dependency"
                    placeholder="Parent task (dependency)"
                    value={tasks.find((t) => t.id === linkParentId)?.title ?? ""}
                    selectedOptions={linkParentId ? [linkParentId] : []}
                    onOptionSelect={(_ev, data) => setLinkParentId(String(data.optionValue ?? ""))}
                    style={{ width: "100%", minWidth: 0, maxWidth: "100%", minHeight: "44px" }}
                  >
                    {tasks
                      .filter((t) => t.id !== activeTask?.id)
                      .map((t) => (
                        <Option key={t.id} value={t.id} text={t.title}>
                          {t.title}
                        </Option>
                      ))}
                  </Dropdown>
                </div>
                <Button
                  size="small"
                  appearance="outline"
                  className={styles.taskActionButton}
                  disabled={drawerSaving || !linkParentId.trim() || !activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject || drawerSaving) return;
                    setDrawerSaving(true);
                    void api
                      .kanbanTaskAction(selectedProject.id, activeTask.id, "link", { parentId: linkParentId.trim() })
                      .then(() => setTaskActionMsg("Dependency linked (parent → this task)."))
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Link failed"))
                      .finally(() => setDrawerSaving(false));
                  }}
                >
                  Link Parent
                </Button>
                <Button
                  size="small"
                  appearance="outline"
                  className={styles.taskActionButton}
                  disabled={drawerSaving || !linkParentId.trim() || !activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject || drawerSaving) return;
                    setDrawerSaving(true);
                    void api
                      .kanbanTaskAction(selectedProject.id, activeTask.id, "unlink", { parentId: linkParentId.trim() })
                      .then(() => setTaskActionMsg("Dependency unlinked."))
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Unlink failed"))
                      .finally(() => setDrawerSaving(false));
                  }}
                >
                  Unlink
                </Button>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                <Caption1 className={styles.fieldLabel}>Task model override</Caption1>
                <ProviderModelSelect
                  providers={modelProviders}
                  provider={modelProviderSlug}
                  model={modelSelection}
                  providerLabel="Override provider"
                  modelLabel="Override model"
                  disabled={drawerSaving || !activeTask || !selectedProject}
                  onProviderChange={(slug, firstModel) => {
                    setModelProviderSlug(slug);
                    setModelSelection(firstModel);
                  }}
                  onModelChange={setModelSelection}
                />
                {modelProviders.length === 0 && (
                  <Caption1 className={styles.subtle}>
                    No registered providers loaded — authenticate a provider in Hermes to enable model overrides.
                  </Caption1>
                )}
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  <Button
                    size="small"
                    appearance="outline"
                    className={styles.taskActionButton}
                    disabled={drawerSaving || !activeTask || !selectedProject || !modelSelection}
                    onClick={() => {
                      if (!activeTask || !selectedProject || drawerSaving) return;
                      setDrawerSaving(true);
                      void api
                        .kanbanTaskAction(selectedProject.id, activeTask.id, "set-model", {
                          model: modelSelection,
                          ...(modelProviderSlug ? { provider: modelProviderSlug } : {}),
                        })
                        .then(() => reloadBoard())
                        .then(() => setTaskActionMsg("Task model override updated."))
                        .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Set-model failed"))
                        .finally(() => setDrawerSaving(false));
                    }}
                  >
                    Set model
                  </Button>
                  {activeTask?.modelOverride && (
                    <Button
                      size="small"
                      appearance="outline"
                      className={styles.taskActionButton}
                      disabled={drawerSaving || !activeTask || !selectedProject}
                      onClick={() => {
                        if (!activeTask || !selectedProject || drawerSaving) return;
                        setDrawerSaving(true);
                        void api
                          .kanbanTaskAction(selectedProject.id, activeTask.id, "set-model", { model: null })
                          .then(() => reloadBoard())
                          .then(() => {
                            setModelSelection("");
                            setTaskActionMsg("Task model override cleared.");
                          })
                          .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Clear override failed"))
                          .finally(() => setDrawerSaving(false));
                      }}
                    >
                      Clear override
                    </Button>
                  )}
                </div>
              </div>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <Button
                  size="small"
                  appearance="outline"
                  className={styles.taskActionButton}
                  disabled={!activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject) return;
                    void api
                      .kanbanTaskAction(selectedProject.id, activeTask.id, "archive", {})
                      .then(() => api.getProjectKanban(selectedProject.id))
                      .then((res) => {
                        applyForProject(selectedProject.id, () => setTasks(res.tasks));
                        setActiveTask(null);
                        setTaskActionMsg("Task archived.");
                      })
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Archive failed"));
                  }}
                >
                  Archive
                </Button>
              </div>
              {showRuns.length > 0 && (
                <div>
                  <Caption1 className={styles.fieldLabel}>Runs ({showRuns.length})</Caption1>
                  {showRuns.slice(-5).map((r) => (
                    <Caption1
                      key={`${String(r.id ?? r.profile ?? "run")}:${String(r.started_at ?? "")}`}
                      className={styles.subtle}
                      style={{ display: "block" }}
                    >
                      {String(r.profile ?? "unknown")} · {String(r.status ?? r.outcome ?? "")}
                      {typeof r.started_at === "number" ? ` · ${new Date(r.started_at * 1000).toLocaleString()}` : ""}
                      {typeof r.summary === "string" && r.summary ? ` — ${r.summary.slice(0, 160)}` : ""}
                      {typeof r.error === "string" && r.error ? ` · error: ${r.error.slice(0, 120)}` : ""}
                    </Caption1>
                  ))}
                </div>
              )}
              {showEvents.length > 0 && (
                <div>
                  <Caption1 className={styles.fieldLabel}>Recent events</Caption1>
                  {showEvents.slice(-8).map((e) => (
                    <Caption1
                      key={`${String(e.kind ?? "event")}:${String(e.created_at ?? "")}:${String(e.run_id ?? "")}`}
                      className={styles.subtle}
                      style={{ display: "block" }}
                    >
                      {String(e.kind ?? "event")}
                      {typeof e.created_at === "number" ? ` · ${new Date(e.created_at * 1000).toLocaleString()}` : ""}
                    </Caption1>
                  ))}
                </div>
              )}
              <div>
                <Caption1 className={styles.fieldLabel}>Attachments</Caption1>
                {attachmentRows.length === 0 ? (
                  <Caption1 className={styles.subtle} style={{ display: "block" }}>
                    {taskAttachments === null ? "Loading attachments…" : "No attachments."}
                  </Caption1>
                ) : (
                  attachmentRows.map((a, i) => (
                    <div
                      key={String(a.id ?? i)}
                      style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}
                    >
                      <Caption1>
                        {String(a.name ?? a.filename ?? a.id ?? "attachment")}
                        {typeof a.size === "number" ? ` · ${(a.size / 1024).toFixed(1)} KiB` : ""}
                      </Caption1>
                      {a.id !== undefined && a.id !== null && (
                        <Button
                          size="small"
                          appearance="subtle"
                          className={styles.taskActionButton}
                          disabled={drawerSaving || !selectedProject}
                          onClick={() => {
                            if (!selectedProject || drawerSaving || a.id == null) return;
                            setDrawerSaving(true);
                            void api
                              .removeKanbanAttachment(selectedProject.id, String(a.id))
                              .then(() => api.listKanbanAttachments(selectedProject.id, activeTask?.id ?? ""))
                              .then((list) => setTaskAttachments(list))
                              .then(() => setTaskActionMsg("Attachment removed."))
                              .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Remove failed"))
                              .finally(() => setDrawerSaving(false));
                          }}
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  ))
                )}
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "6px" }}>
                  <Input
                    style={{ flex: "1 1 180px", minWidth: 0, minHeight: "44px" }}
                    aria-label="Attachment server file path"
                    placeholder="Server file path to attach…"
                    value={attachPath}
                    onChange={(_ev, d) => setAttachPath(d.value)}
                  />
                  <Button
                    size="small"
                    appearance="outline"
                    className={styles.taskActionButton}
                    disabled={drawerSaving || !attachPath.trim() || !activeTask || !selectedProject}
                    onClick={() => {
                      if (!activeTask || !selectedProject || drawerSaving) return;
                      setDrawerSaving(true);
                      void api
                        .attachKanbanTask(selectedProject.id, activeTask.id, { path: attachPath.trim() })
                        .then(() => api.listKanbanAttachments(selectedProject.id, activeTask.id))
                        .then((list) => {
                          setTaskAttachments(list);
                          setAttachPath("");
                          setTaskActionMsg("File attached.");
                        })
                        .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Attach failed"))
                        .finally(() => setDrawerSaving(false));
                    }}
                  >
                    Attach file
                  </Button>
                </div>
                <Caption1 className={styles.subtle}>
                  Files must live in a workspace directory on this machine (≤25 MiB).
                </Caption1>
              </div>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <Button
                  size="small"
                  appearance="subtle"
                  className={styles.taskActionButton}
                  aria-expanded={taskLogText !== null}
                  disabled={!activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject) return;
                    if (taskLogText !== null) {
                      setTaskLogText(null);
                      return;
                    }
                    void api
                      .getKanbanTaskLog(selectedProject.id, activeTask.id)
                      .then((r) => setTaskLogText(r.output ?? ""))
                      .catch((e) =>
                        setTaskActionMsg(e instanceof Error ? e.message : "Could not load the worker log."),
                      );
                  }}
                >
                  {taskLogText !== null ? "Hide worker log" : "Show worker log"}
                </Button>
                <Button
                  size="small"
                  appearance="subtle"
                  className={styles.taskActionButton}
                  aria-expanded={taskContextText !== null}
                  disabled={!activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject) return;
                    if (taskContextText !== null) {
                      setTaskContextText(null);
                      return;
                    }
                    void api
                      .getKanbanTaskContext(selectedProject.id, activeTask.id)
                      .then((r) => setTaskContextText(r.output ?? ""))
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Could not load task context."));
                  }}
                >
                  {taskContextText !== null ? "Hide worker context" : "Show worker context"}
                </Button>
              </div>
              {taskLogText !== null && (
                // biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable log region must be keyboard-focusable to scroll
                <section className={styles.diffPre} tabIndex={0} aria-label="Worker log">
                  {taskLogText || "(no worker log output)"}
                </section>
              )}
              {taskContextText !== null && (
                // biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable context region must be keyboard-focusable to scroll
                <section className={styles.diffPre} tabIndex={0} aria-label="Worker context">
                  {taskContextText || "(no context output)"}
                </section>
              )}
              <div>
                <Caption1 className={styles.fieldLabel}>Notifications for this task</Caption1>
                {notifyRows.length === 0 ? (
                  <Caption1 className={styles.subtle} style={{ display: "block" }}>
                    {notifySubs === null ? "Loading subscriptions…" : "No subscriptions."}
                  </Caption1>
                ) : (
                  notifyRows.map((n) => (
                    <div
                      key={`${String(n.platform ?? n.kind ?? "chat")}:${String(n.chat_id ?? n.chatId ?? "")}:${String(n.thread_id ?? "")}`}
                      style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}
                    >
                      <Caption1>
                        {String(n.platform ?? n.kind ?? "chat")} · {String(n.chat_id ?? n.chatId ?? "")}
                        {typeof n.thread_id === "string" && n.thread_id ? ` · thread ${n.thread_id}` : ""}
                      </Caption1>
                      <Button
                        size="small"
                        appearance="subtle"
                        className={styles.taskActionButton}
                        disabled={drawerSaving || !activeTask || !selectedProject}
                        onClick={() => {
                          if (!activeTask || !selectedProject || drawerSaving) return;
                          setDrawerSaving(true);
                          void api
                            .unsubscribeKanbanNotify(selectedProject.id, activeTask.id, {
                              platform: String(n.platform ?? notifyPlatform),
                              chatId: String(n.chat_id ?? n.chatId ?? notifyChatId),
                              threadId: typeof n.thread_id === "string" ? n.thread_id : undefined,
                            })
                            .then(() => api.listKanbanNotify(selectedProject.id, activeTask.id))
                            .then((list) => {
                              setNotifySubs(list);
                              setTaskActionMsg("Subscription removed.");
                            })
                            .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Unsubscribe failed"))
                            .finally(() => setDrawerSaving(false));
                        }}
                      >
                        Unsubscribe
                      </Button>
                    </div>
                  ))
                )}
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "6px" }}>
                  <Input
                    style={{ flex: "0 1 120px", minWidth: 0, minHeight: "44px" }}
                    aria-label="Notify platform"
                    placeholder="Platform (teams)"
                    value={notifyPlatform}
                    onChange={(_ev, d) => setNotifyPlatform(d.value)}
                  />
                  <Input
                    style={{ flex: "1 1 160px", minWidth: 0, minHeight: "44px" }}
                    aria-label="Notify chat ID"
                    placeholder="Chat ID"
                    value={notifyChatId}
                    onChange={(_ev, d) => setNotifyChatId(d.value)}
                  />
                  <Input
                    style={{ flex: "0 1 140px", minWidth: 0, minHeight: "44px" }}
                    aria-label="Notify thread ID (optional)"
                    placeholder="Thread (optional)"
                    value={notifyThreadId}
                    onChange={(_ev, d) => setNotifyThreadId(d.value)}
                  />
                  <Button
                    size="small"
                    appearance="outline"
                    className={styles.taskActionButton}
                    disabled={
                      drawerSaving || !notifyPlatform.trim() || !notifyChatId.trim() || !activeTask || !selectedProject
                    }
                    onClick={() => {
                      if (!activeTask || !selectedProject || drawerSaving) return;
                      setDrawerSaving(true);
                      void api
                        .subscribeKanbanNotify(selectedProject.id, activeTask.id, {
                          platform: notifyPlatform.trim(),
                          chatId: notifyChatId.trim(),
                          threadId: notifyThreadId.trim() || undefined,
                        })
                        .then(() => api.listKanbanNotify(selectedProject.id, activeTask.id))
                        .then((list) => {
                          setNotifySubs(list);
                          setTaskActionMsg("Subscribed to task notifications.");
                        })
                        .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Subscribe failed"))
                        .finally(() => setDrawerSaving(false));
                    }}
                  >
                    Subscribe
                  </Button>
                </div>
              </div>
              <Divider />
              <Caption1 className={styles.subtle}>Push milestone to Microsoft Planner</Caption1>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                {plannerPlans.length > 0 ? (
                  <div style={{ flex: "1 1 160px", minWidth: 0 }}>
                    <label htmlFor="kb-planner-plan" className={styles.fieldLabel}>
                      Planner plan
                    </label>
                    <Dropdown
                      id="kb-planner-plan"
                      aria-label="Planner plan"
                      placeholder="Select a plan"
                      value={plannerPlans.find((p) => p.id === plannerPlanId)?.title ?? ""}
                      selectedOptions={plannerPlanId ? [plannerPlanId] : []}
                      onOptionSelect={(_ev, data) => {
                        const nextPlanId = String(data.optionValue ?? "");
                        setPlannerPlanId(nextPlanId);
                        setPlannerBucketId("");
                        setPlannerBuckets([]);
                        setPlannerBucketsForPlanId(null);
                        loadPlannerBuckets(nextPlanId);
                      }}
                      style={{ width: "100%", minHeight: "44px" }}
                    >
                      {plannerPlans.map((p) => (
                        <Option key={p.id} value={p.id} text={p.title}>
                          {p.title}
                        </Option>
                      ))}
                    </Dropdown>
                  </div>
                ) : (
                  <Input
                    style={{ flex: "1 1 160px", minWidth: 0, minHeight: "44px" }}
                    aria-label="Planner Plan ID"
                    placeholder="Planner Plan ID"
                    value={plannerPlanId}
                    onChange={(_ev, d) => {
                      setPlannerPlanId(d.value);
                      setPlannerBucketId("");
                    }}
                    onBlur={(ev) => {
                      const nextPlanId = ev.currentTarget.value.trim();
                      if (nextPlanId && nextPlanId !== plannerBucketsForPlanId) {
                        setPlannerBuckets([]);
                        setPlannerBucketsForPlanId(null);
                        loadPlannerBuckets(nextPlanId);
                      }
                    }}
                  />
                )}
                {plannerBucketsForSelectedPlan && plannerBuckets.length > 0 ? (
                  <div style={{ flex: "1 1 160px", minWidth: 0 }}>
                    <label htmlFor="kb-planner-bucket" className={styles.fieldLabel}>
                      Planner bucket
                    </label>
                    <Dropdown
                      id="kb-planner-bucket"
                      aria-label="Planner bucket"
                      placeholder="Select a bucket"
                      value={plannerBuckets.find((b) => b.id === plannerBucketId)?.name ?? ""}
                      selectedOptions={plannerBucketId ? [plannerBucketId] : []}
                      onOptionSelect={(_ev, data) => setPlannerBucketId(String(data.optionValue ?? ""))}
                      style={{ width: "100%", minHeight: "44px" }}
                    >
                      {plannerBuckets.map((b) => (
                        <Option key={b.id} value={b.id} text={b.name}>
                          {b.name}
                        </Option>
                      ))}
                    </Dropdown>
                  </div>
                ) : (
                  <Input
                    style={{ flex: "1 1 160px", minWidth: 0, minHeight: "44px" }}
                    aria-label="Planner Bucket ID"
                    placeholder="Bucket ID"
                    value={plannerBucketId}
                    onChange={(_ev, d) => setPlannerBucketId(d.value)}
                  />
                )}
                <Button
                  size="small"
                  appearance="secondary"
                  className={styles.target44}
                  disabled={
                    drawerSaving || !plannerPlanId.trim() || !plannerBucketId.trim() || !activeTask || !selectedProject
                  }
                  onClick={() => {
                    if (!activeTask || !selectedProject || drawerSaving) return;
                    setDrawerSaving(true);
                    void api
                      .pushKanbanToPlanner(
                        selectedProject.id,
                        plannerPlanId.trim(),
                        plannerBucketId.trim(),
                        activeTask.title,
                        activeTask.id,
                      )
                      .then(() => setTaskActionMsg("Pushed to Microsoft Planner."))
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Planner push failed"))
                      .finally(() => setDrawerSaving(false));
                  }}
                >
                  Push
                </Button>
              </div>
              {showPlannerManualCaption && (
                <Caption1 className={styles.subtle}>
                  Could not load Microsoft Planner plans or buckets. Connect Microsoft 365 in Knowledge, or enter the
                  plan and bucket IDs manually.
                </Caption1>
              )}
              {taskActionMsg && (
                <Caption1 className={styles.subtle} role="status">
                  {taskActionMsg}
                </Caption1>
              )}
            </DialogContent>
            <DialogActions>
              <Button appearance="primary" className={styles.target44} onClick={closeTaskDialog}>
                Done
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      <Dialog
        open={dispatchOpen}
        onOpenChange={(_ev, d) => {
          if (!d.open) setDispatchOpen(false);
        }}
      >
        <DialogSurface style={{ maxWidth: "560px", width: "92vw", maxHeight: "calc(100dvh - 32px)" }}>
          <DialogBody>
            <DialogTitle>Dispatch board workers</DialogTitle>
            <DialogContent style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <Caption1 className={styles.subtle}>
                One dispatcher pass over {selectedProject?.hermesKanbanBoard ?? "this board"}: ready tasks can be
                claimed and workers spawned. Keep dry-run on to preview without starting any work.
              </Caption1>
              <Checkbox
                label="Dry run (preview only — spawn nothing)"
                checked={dispatchDryRun}
                onChange={(_ev, d) => setDispatchDryRun(Boolean(d.checked))}
              />
              {dispatchOutput !== null && (
                // biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable output region must be keyboard-focusable to scroll
                <section className={styles.diffPre} tabIndex={0} aria-label="Dispatch output">
                  {dispatchOutput}
                </section>
              )}
            </DialogContent>
            <DialogActions>
              <Button appearance="subtle" className={styles.target44} onClick={() => setDispatchOpen(false)}>
                Close
              </Button>
              <Button appearance="primary" className={styles.target44} disabled={boardBusy} onClick={handleDispatch}>
                {boardBusy ? "Dispatching…" : dispatchDryRun ? "Preview dispatch" : "Dispatch now"}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
