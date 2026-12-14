import { useEffect, useState } from "react";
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
  Divider,
  Input,
  makeStyles,
  Spinner,
  Subtitle1,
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
  PeopleTeamRegular,
  SettingsRegular,
  TaskListSquareLtrRegular,
} from "@fluentui/react-icons";
import type { AgentProfile, ProjectContext } from "@hermes365/contracts";
import type {
  DiscussionResultDto,
  Hermes365ApiClient,
  KanbanTaskDto,
} from "../api/client.js";

const useStyles = makeStyles({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
    padding: "24px 32px 32px",
    maxWidth: "1160px",
    margin: "0 auto",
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
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
    gap: "12px",
  },
  card: {
    padding: "14px 16px",
    borderRadius: tokens.borderRadiusLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyBase,
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    cursor: "pointer",
    textAlign: "left",
    transitionProperty: "background-color, border-color, box-shadow",
    transitionDuration: "120ms",
    ":hover": {
      backgroundColor: tokens.colorNeutralBackground1Hover,
      boxShadow: tokens.shadow4,
    },
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: "2px",
      outlineColor: tokens.colorStrokeFocus2,
    },
  },
  cardSelected: {
    border: `1px solid ${tokens.colorBrandStroke1}`,
    backgroundColor: tokens.colorNeutralBackground1Selected,
    color: tokens.colorNeutralForeground1,
    boxShadow: tokens.shadow4,
  },
  columns: {
    display: "flex",
    gap: "12px",
    overflowX: "auto",
    paddingBottom: "8px",
    alignItems: "flex-start",
  },
  col: {
    minWidth: "248px",
    maxWidth: "280px",
    flex: "0 0 256px",
    maxHeight: "62vh",
    overflowY: "auto",
    padding: "10px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    display: "flex",
    flexDirection: "column",
    gap: "8px",
  },
  taskRow: {
    padding: "10px 12px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground1,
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
}

export function ProjectsView({
  projects,
  agents,
  api,
  onRefreshProjects,
}: ProjectsViewProps) {
  const styles = useStyles();
  const [selectedId, setSelectedId] = useState<string | null>(projects[0]?.id ?? null);
  const [subTab, setSubTab] = useState<"kanban" | "discussion" | "worktrees" | "settings">("kanban");
  const [tasks, setTasks] = useState<KanbanTaskDto[]>([]);
  const [worktrees, setWorktrees] = useState<Array<Record<string, unknown>>>([]);
  const [savedDiscussions, setSavedDiscussions] = useState<
    Array<{ id: string; topic: string; participants: string[]; turns: Array<{ profileSlug: string; output: string }>; createdAt: string }>
  >([]);
  const [activeTask, setActiveTask] = useState<KanbanTaskDto | null>(null);
  const [taskComment, setTaskComment] = useState("");
  const [taskAssignee, setTaskAssignee] = useState("");
  const [taskActionMsg, setTaskActionMsg] = useState<string | null>(null);
  const [plannerPlanId, setPlannerPlanId] = useState("");
  const [plannerBucketId, setPlannerBucketId] = useState("");
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [swarmGoal, setSwarmGoal] = useState("");
  const [importing, setImporting] = useState(false);

  const [editGitRepo, setEditGitRepo] = useState("");
  const [editSharePointSite, setEditSharePointSite] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editPolicy, setEditPolicy] = useState<"strict" | "standard" | "high_autonomy">("standard");
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);

  const [topic, setTopic] = useState("");
  const [selectedAgents, setSelectedAgents] = useState<string[]>(
    agents.slice(0, 2).map((a) => a.slug)
  );
  const [discussing, setDiscussing] = useState(false);
  const [discussionResult, setDiscussionResult] = useState<DiscussionResultDto | null>(null);

  const selectedProject = projects.find((p) => p.id === selectedId) ?? projects[0] ?? null;

  useEffect(() => {
    if (!selectedProject) return;
    setEditGitRepo(selectedProject.gitRepoPath ?? "");
    setEditSharePointSite(selectedProject.sharepointSiteId ?? "");
    setEditDescription(selectedProject.description ?? "");
    setEditPolicy(selectedProject.approvalPolicy);
    setSettingsMsg(null);
    void api
      .getProjectKanban(selectedProject.id)
      .then((res) => setTasks(res.tasks))
      .catch(() => setTasks([]));
    void api
      .listProjectWorktrees(selectedProject.id)
      .then(setWorktrees)
      .catch(() => setWorktrees([]));
    void api
      .listProjectDiscussions(selectedProject.id)
      .then(setSavedDiscussions)
      .catch(() => setSavedDiscussions([]));
  }, [api, selectedProject?.id]);

  const handleImport = async () => {
    setImporting(true);
    try {
      await api.importHermesProjects();
      onRefreshProjects();
    } finally {
      setImporting(false);
    }
  };

  const handleRunDiscussion = async () => {
    if (!selectedProject || !topic.trim() || selectedAgents.length < 2) return;
    setDiscussing(true);
    try {
      const res = await api.runProjectDiscussion(selectedProject.id, {
        topic: topic.trim(),
        participants: selectedAgents,
        rounds: 1,
      });
      setDiscussionResult(res);
      void api.listProjectDiscussions(selectedProject.id).then(setSavedDiscussions).catch(() => undefined);
    } finally {
      setDiscussing(false);
    }
  };

  const toggleParticipant = (slug: string) => {
    setSelectedAgents((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug].slice(0, 6)
    );
  };

  const statuses = ["todo", "scheduled", "ready", "in_progress", "review", "blocked", "done"];

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div>
          <Subtitle1 as="h1">Projects ({projects.length})</Subtitle1>
          <div>
            <Caption1 className={styles.subtle}>
              Isolated project contexts bound to native Hermes Kanban boards and Git worktrees.
            </Caption1>
          </div>
        </div>
        <Button
          appearance="secondary"
          icon={<ArrowDownloadRegular />}
          disabled={importing}
          onClick={() => void handleImport()}
        >
          {importing ? "Importing..." : "Import Existing Hermes Projects"}
        </Button>
      </div>

      {projects.length === 0 ? (
        <Caption1 className={styles.subtle}>
          No projects registered yet. Click "Import Existing Hermes Projects" to bind your local Hermes workspaces without moving any files.
        </Caption1>
      ) : (
        <div className={styles.grid}>
          {projects.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`${styles.card} ${selectedProject?.id === p.id ? styles.cardSelected : ""}`}
              onClick={() => setSelectedId(p.id)}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <Text weight="semibold" size={300}>
                  {p.name}
                </Text>
                <Badge appearance="tint" size="small">
                  {p.approvalPolicy}
                </Badge>
              </div>
              <Caption1 className={styles.subtle}>{p.description || p.slug}</Caption1>
              <Caption1 className={styles.subtle}>
                Board: {p.hermesKanbanBoard ?? "default"} · Lead: {p.chiefAgentSlug}
              </Caption1>
            </button>
          ))}
        </div>
      )}

      {selectedProject && (
        <>
          <Divider />
          <div className={styles.header}>
            <Text weight="semibold" size={400}>
              {selectedProject.name}
            </Text>
            <TabList
              size="small"
              selectedValue={subTab}
              onTabSelect={(_ev, d) => setSubTab(d.value as "kanban" | "discussion" | "worktrees" | "settings")}
              aria-label="Project sections"
            >
              <Tab value="kanban" icon={<TaskListSquareLtrRegular />}>
                Kanban ({tasks.length})
              </Tab>
              <Tab value="discussion" icon={<PeopleTeamRegular />}>
                Discussions ({savedDiscussions.length})
              </Tab>
              <Tab value="worktrees" icon={<BranchRegular />}>
                Worktrees ({worktrees.length})
              </Tab>
              <Tab value="settings" icon={<SettingsRegular />}>
                Settings
              </Tab>
            </TabList>
          </div>

          {subTab === "kanban" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div style={{ display: "flex", gap: "8px" }}>
                <Input
                  style={{ flex: 1 }}
                  placeholder="Create a new native Hermes Kanban task..."
                  aria-label="New Kanban task title"
                  value={newTaskTitle}
                  onChange={(_ev, d) => setNewTaskTitle(d.value)}
                />
                <Button
                  appearance="primary"
                  size="small"
                  disabled={!newTaskTitle.trim()}
                  onClick={() => {
                    const title = newTaskTitle.trim();
                    setNewTaskTitle("");
                    void api
                      .createKanbanTask(selectedProject.id, { title })
                      .then(() => api.getProjectKanban(selectedProject.id))
                      .then((res) => setTasks(res.tasks))
                      .catch(() => undefined);
                  }}
                >
                  Add Task
                </Button>
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                <Input
                  style={{ flex: 1 }}
                  placeholder="Launch a native Hermes Kanban Swarm (parallel workers -> verifier -> synthesizer)..."
                  aria-label="Kanban Swarm goal"
                  value={swarmGoal}
                  onChange={(_ev, d) => setSwarmGoal(d.value)}
                />
                <Button
                  appearance="secondary"
                  size="small"
                  disabled={!swarmGoal.trim()}
                  onClick={() => {
                    const goal = swarmGoal.trim();
                    setSwarmGoal("");
                    void api
                      .launchKanbanSwarm(selectedProject.id, goal)
                      .then(() => api.getProjectKanban(selectedProject.id))
                      .then((res) => setTasks(res.tasks))
                      .catch(() => undefined);
                  }}
                >
                  Launch Swarm
                </Button>
              </div>
              <div className={styles.columns}>
              {statuses.map((st) => {
                const colTasks = tasks.filter((t) => t.status === st);
                return (
                  <div key={st} className={styles.col}>
                    <Text weight="semibold" size={200}>
                      {st.toUpperCase()} ({colTasks.length})
                    </Text>
                    {colTasks.length === 0 ? (
                      <Caption1 className={styles.subtle}>Empty</Caption1>
                    ) : (
                      colTasks.map((t) => (
                        <div key={t.id} className={styles.taskRow}>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTask(t);
                              setTaskAssignee(t.assignee ?? "");
                              setTaskComment("");
                              setTaskActionMsg(null);
                            }}
                            style={{
                              border: "none",
                              background: "transparent",
                              color: "inherit",
                              padding: 0,
                              textAlign: "left",
                              cursor: "pointer",
                              width: "100%",
                            }}
                          >
                            <Text size={200} weight="medium">
                              {t.title}
                            </Text>
                          </button>
                          {t.assignee && (
                            <div>
                              <Caption1 className={styles.subtle}>{t.assignee}</Caption1>
                            </div>
                          )}
                          {t.status !== "done" && (
                            <div style={{ display: "flex", gap: "4px", marginTop: "6px" }}>
                              <Button
                                size="small"
                                appearance="subtle"
                                onClick={() =>
                                  void api
                                    .transitionKanbanTask(selectedProject.id, t.id, "complete")
                                    .then(() => api.getProjectKanban(selectedProject.id))
                                    .then((res) => setTasks(res.tasks))
                                    .catch(() => undefined)
                                }
                              >
                                Done
                              </Button>
                              <Button
                                size="small"
                                appearance="subtle"
                                onClick={() =>
                                  void api
                                    .transitionKanbanTask(selectedProject.id, t.id, "request-review")
                                    .then(() => api.getProjectKanban(selectedProject.id))
                                    .then((res) => setTasks(res.tasks))
                                    .catch(() => undefined)
                                }
                              >
                                Review
                              </Button>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                );
              })}
              </div>
            </div>
          )}

          {subTab === "discussion" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <Caption1 className={styles.subtle}>
                Select 2–6 existing specialist agents for a bounded discussion round with executive synthesis.
              </Caption1>
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                {agents.slice(0, 14).map((a) => (
                  <Button
                    key={a.slug}
                    size="small"
                    appearance={selectedAgents.includes(a.slug) ? "primary" : "outline"}
                    onClick={() => toggleParticipant(a.slug)}
                  >
                    {a.displayName}
                  </Button>
                ))}
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                <Input
                  style={{ flex: 1 }}
                  placeholder="Enter architectural question or project decision topic..."
                  value={topic}
                  onChange={(_ev, data) => setTopic(data.value)}
                />
                <Button
                  appearance="primary"
                  disabled={discussing || selectedAgents.length < 2 || !topic.trim()}
                  onClick={() => void handleRunDiscussion()}
                >
                  {discussing ? <Spinner size="tiny" /> : "Run Discussion"}
                </Button>
              </div>

              {discussionResult && (
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  {discussionResult.turns.map((turn, idx) => (
                    <div key={`${turn.runId}-${idx}`} className={styles.taskRow}>
                      <Text weight="semibold" size={200}>
                        {turn.profileSlug} · Round {turn.round}
                      </Text>
                      <div style={{ marginTop: "4px", whiteSpace: "pre-wrap" }}>
                        <Text size={300}>{turn.text}</Text>
                      </div>
                    </div>
                  ))}
                  <div className={styles.col}>
                    <Text weight="semibold" size={300}>
                      Executive Synthesis
                    </Text>
                    <Text size={300} style={{ whiteSpace: "pre-wrap" }}>
                      {discussionResult.synthesis}
                    </Text>
                  </div>
                </div>
              )}

              {savedDiscussions.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "8px" }}>
                  <Text weight="semibold" size={300}>
                    Saved Discussions ({savedDiscussions.length})
                  </Text>
                  {savedDiscussions.map((disc) => (
                    <div key={disc.id} className={styles.taskRow}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
                        <Text weight="semibold" size={300}>{disc.topic}</Text>
                        <Caption1 className={styles.subtle}>{new Date(disc.createdAt).toLocaleString()}</Caption1>
                      </div>
                      <Caption1 className={styles.subtle}>
                        Participants: {disc.participants.join(", ")} · {disc.turns.length} turn(s)
                      </Caption1>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {subTab === "worktrees" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <Caption1 className={styles.subtle}>
                Isolated Git worktrees managed by Hermes for modifying agent tasks.
              </Caption1>
              {worktrees.length === 0 ? (
                <Caption1 className={styles.subtle}>No active Hermes Git worktrees reported for this project.</Caption1>
              ) : (
                worktrees.map((wt, idx) => (
                  <div key={idx} className={styles.taskRow}>
                    <Text weight="semibold" size={300}>
                      {String(wt.branch ?? wt.name ?? `worktree-${idx + 1}`)}
                    </Text>
                    <div>
                      <Caption1 className={styles.subtle}>{String(wt.path ?? wt.dir ?? "")}</Caption1>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {subTab === "settings" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px", maxWidth: "560px" }}>
              <Textarea
                placeholder="Project description"
                aria-label="Project description"
                value={editDescription}
                onChange={(_ev, d) => setEditDescription(d.value)}
              />
              <Input
                placeholder="Git repository path (e.g. /Users/.../repo)"
                aria-label="Git repository path"
                value={editGitRepo}
                onChange={(_ev, d) => setEditGitRepo(d.value)}
              />
              <Input
                placeholder="SharePoint Site ID (optional)"
                aria-label="SharePoint Site ID"
                value={editSharePointSite}
                onChange={(_ev, d) => setEditSharePointSite(d.value)}
              />
              <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                <Caption1 className={styles.subtle}>Approval policy:</Caption1>
                {(["strict", "standard", "high_autonomy"] as const).map((pol) => (
                  <Button
                    key={pol}
                    size="small"
                    appearance={editPolicy === pol ? "primary" : "subtle"}
                    onClick={() => setEditPolicy(pol)}
                  >
                    {pol}
                  </Button>
                ))}
              </div>
              {settingsMsg && <Caption1 className={styles.subtle}>{settingsMsg}</Caption1>}
              <div style={{ display: "flex", gap: "8px", justifyContent: "space-between" }}>
                <Button
                  appearance="primary"
                  size="small"
                  onClick={() =>
                    void api
                      .patchProject(selectedProject.id, {
                        description: editDescription,
                        gitRepoPath: editGitRepo || null,
                        sharepointSiteId: editSharePointSite || null,
                        approvalPolicy: editPolicy,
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
                <Button
                  appearance="subtle"
                  size="small"
                  icon={<DeleteRegular />}
                  onClick={() =>
                    void api
                      .deleteProject(selectedProject.id)
                      .then(() => {
                        setSelectedId(null);
                        onRefreshProjects();
                      })
                      .catch(() => undefined)
                  }
                >
                  Delete Project
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      <Dialog
        open={Boolean(activeTask && selectedProject)}
        onOpenChange={(_ev, d) => {
          if (!d.open) setActiveTask(null);
        }}
      >
        <DialogSurface style={{ maxWidth: "560px", width: "92vw" }}>
          <DialogBody>
            <DialogTitle>{activeTask?.title}</DialogTitle>
            <DialogContent style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <Caption1 className={styles.subtle}>
                Status: {activeTask?.status} · Task ID: {activeTask?.id}
              </Caption1>
              <div style={{ display: "flex", gap: "8px" }}>
                <Input
                  style={{ flex: 1 }}
                  placeholder="Assign to agent slug (e.g. chief-of-staff)"
                  value={taskAssignee}
                  onChange={(_ev, d) => setTaskAssignee(d.value)}
                />
                <Button
                  size="small"
                  appearance="secondary"
                  disabled={!taskAssignee.trim() || !activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject) return;
                    void api
                      .assignKanbanTask(selectedProject.id, activeTask.id, taskAssignee.trim())
                      .then(() => {
                        setTaskActionMsg(`Assigned to ${taskAssignee.trim()}.`);
                        return api.getProjectKanban(selectedProject.id);
                      })
                      .then((res) => setTasks(res.tasks))
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Assign failed"));
                  }}
                >
                  Assign
                </Button>
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                <Input
                  style={{ flex: 1 }}
                  placeholder="Add a comment to this task..."
                  value={taskComment}
                  onChange={(_ev, d) => setTaskComment(d.value)}
                />
                <Button
                  size="small"
                  appearance="secondary"
                  disabled={!taskComment.trim() || !activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject) return;
                    void api
                      .commentKanbanTask(selectedProject.id, activeTask.id, taskComment.trim())
                      .then(() => {
                        setTaskComment("");
                        setTaskActionMsg("Comment posted.");
                      })
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Comment failed"));
                  }}
                >
                  Comment
                </Button>
              </div>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <Button
                  size="small"
                  appearance="outline"
                  onClick={() => {
                    if (!activeTask || !selectedProject) return;
                    void api
                      .decomposeKanbanTask(selectedProject.id, activeTask.id)
                      .then(() => {
                        setTaskActionMsg("Decomposed into subtasks.");
                        return api.getProjectKanban(selectedProject.id);
                      })
                      .then((res) => setTasks(res.tasks))
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Decompose failed"));
                  }}
                >
                  Decompose Subtasks
                </Button>
              </div>
              <Divider />
              <Caption1 className={styles.subtle}>Push milestone to Microsoft Planner</Caption1>
              <div style={{ display: "flex", gap: "8px" }}>
                <Input
                  style={{ flex: 1 }}
                  placeholder="Planner Plan ID"
                  value={plannerPlanId}
                  onChange={(_ev, d) => setPlannerPlanId(d.value)}
                />
                <Input
                  style={{ flex: 1 }}
                  placeholder="Bucket ID"
                  value={plannerBucketId}
                  onChange={(_ev, d) => setPlannerBucketId(d.value)}
                />
                <Button
                  size="small"
                  appearance="secondary"
                  disabled={!plannerPlanId.trim() || !plannerBucketId.trim() || !activeTask || !selectedProject}
                  onClick={() => {
                    if (!activeTask || !selectedProject) return;
                    void api
                      .pushKanbanToPlanner(
                        selectedProject.id,
                        plannerPlanId.trim(),
                        plannerBucketId.trim(),
                        activeTask.title,
                        activeTask.id
                      )
                      .then(() => setTaskActionMsg("Pushed to Microsoft Planner."))
                      .catch((e) => setTaskActionMsg(e instanceof Error ? e.message : "Planner push failed"));
                  }}
                >
                  Push
                </Button>
              </div>
              {taskActionMsg && <Caption1 className={styles.subtle}>{taskActionMsg}</Caption1>}
            </DialogContent>
            <DialogActions>
              <Button appearance="primary" onClick={() => setActiveTask(null)}>
                Done
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
