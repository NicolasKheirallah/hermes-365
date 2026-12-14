import type {
  AgentProfile,
  ApprovalDecisionInput,
  ApprovalRequest,
  CreateRunInput,
  HealthDetailed,
  ProjectContext,
  RunEvent,
  RunStatus,
} from "@hermes365/contracts";

export interface KanbanTaskDto {
  id: string;
  title: string;
  status: string;
  assignee: string | null;
  boardSlug: string;
}

export interface DiscussionResultDto {
  discussionId: string;
  topic: string;
  participants: string[];
  turns: Array<{
    round: number;
    profileSlug: string;
    text: string;
    runId: string;
    timestamp: string;
  }>;
  synthesis: string;
}

export interface SkillDto {
  slug: string;
  name: string;
  description: string;
  scope: "global" | "profile";
  category: string | null;
  tags: string[];
}

export interface ToolsetDto {
  name: string;
  label: string;
  description: string;
  enabled: boolean;
  configured: boolean;
  tools: string[];
}

export interface AuditEventDto {
  id: string;
  correlationId: string;
  actorOid: string;
  action: string;
  target: string;
  outcome: "allowed" | "denied" | "error";
  createdAt: string;
}

export class Hermes365ApiClient {
  constructor(
    private readonly getToken: () => Promise<string | null>,
    private readonly baseUrl = ""
  ) {}

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = await this.getToken();
    const headers = new Headers(init.headers);
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const res = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
    }
    return (await res.json()) as T;
  }

  getHealth(): Promise<HealthDetailed> {
    return this.request<HealthDetailed>("/api/v1/health");
  }

  async listAgents(): Promise<AgentProfile[]> {
    const data = await this.request<{ agents: AgentProfile[] }>("/api/v1/agents");
    return data.agents;
  }

  async getModelOptions(profileSlug?: string): Promise<{
    providers: Array<{
      slug: string;
      name: string;
      is_current?: boolean;
      authenticated?: boolean;
      models: string[];
    }>;
  }> {
    const q = profileSlug ? `?profile=${encodeURIComponent(profileSlug)}` : "";
    return this.request(`/api/v1/models/options${q}`);
  }

  async setAgentModel(
    slug: string,
    payload: { model: string; provider?: string }
  ): Promise<AgentProfile> {
    return this.request<AgentProfile>(`/api/v1/agents/${encodeURIComponent(slug)}/model`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  }

  createRun(input: CreateRunInput): Promise<RunStatus> {
    return this.request<RunStatus>("/api/v1/runs", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async *streamRunEvents(
    profileSlug: string,
    runId: string,
    signal?: AbortSignal
  ): AsyncGenerator<RunEvent, void, void> {
    const token = await this.getToken();
    const headers: Record<string, string> = { Accept: "text/event-stream" };
    if (token) headers.Authorization = `Bearer ${token}`;

    const url = `${this.baseUrl}/api/v1/runs/${encodeURIComponent(runId)}/events?profile=${encodeURIComponent(profileSlug)}`;
    const res = await fetch(url, { headers, signal });
    if (!res.ok || !res.body) {
      throw new Error(`SSE stream failed with HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const dataLines = frame
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim());
          if (dataLines.length === 0) continue;
          try {
            yield JSON.parse(dataLines.join("\n")) as RunEvent;
          } catch {
            // Skip non-JSON keepalive comments
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  async listApprovals(): Promise<ApprovalRequest[]> {
    const data = await this.request<{ approvals: ApprovalRequest[] }>("/api/v1/approvals");
    return data.approvals;
  }

  decideApproval(id: string, input: ApprovalDecisionInput): Promise<ApprovalRequest> {
    return this.request<ApprovalRequest>(`/api/v1/approvals/${encodeURIComponent(id)}/decide`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async listAuditEvents(): Promise<AuditEventDto[]> {
    const data = await this.request<{ events: AuditEventDto[] }>("/api/v1/audit");
    return data.events;
  }

  async listProjects(): Promise<ProjectContext[]> {
    const data = await this.request<{ projects: ProjectContext[] }>("/api/v1/projects");
    return data.projects;
  }

  async importHermesProjects(): Promise<ProjectContext[]> {
    const data = await this.request<{ projects: ProjectContext[] }>(
      "/api/v1/projects/import-hermes",
      { method: "POST" }
    );
    return data.projects;
  }

  async getProjectKanban(projectId: string): Promise<{ boardSlug: string; tasks: KanbanTaskDto[] }> {
    return this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/kanban`);
  }

  async createKanbanTask(
    projectId: string,
    payload: { title: string; body?: string; assignee?: string }
  ): Promise<void> {
    await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async runProjectDiscussion(
    projectId: string,
    payload: { topic: string; participants: string[]; rounds?: number }
  ): Promise<DiscussionResultDto> {
    return this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/discussions`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async upsertProject(project: Partial<ProjectContext> & { slug: string; name: string }): Promise<ProjectContext> {
    return this.request<ProjectContext>("/api/v1/projects", {
      method: "POST",
      body: JSON.stringify(project),
    });
  }

  async listDecisions(projectId: string): Promise<Array<{ id: string; title: string; rationale: string; sourceUrl: string | null; createdAt: string }>> {
    const data = await this.request<{ decisions: Array<{ id: string; title: string; rationale: string; sourceUrl: string | null; createdAt: string }> }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/decisions`
    );
    return data.decisions;
  }

  async recordDecision(projectId: string, payload: { title: string; rationale: string; sourceUrl?: string }): Promise<void> {
    await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/decisions`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async listJobs(profile?: string): Promise<{ profile: string; jobs: Array<Record<string, unknown>> }> {
    const q = profile ? `?profile=${encodeURIComponent(profile)}` : "";
    return this.request(`/api/v1/jobs${q}`);
  }

  async controlJob(jobId: string, action: "pause" | "resume" | "run", profileSlug?: string): Promise<void> {
    await this.request(`/api/v1/jobs/${encodeURIComponent(jobId)}/${action}`, {
      method: "POST",
      body: JSON.stringify({ profileSlug }),
    });
  }

  async steerRun(runId: string, profileSlug: string, message: string): Promise<void> {
    await this.request(`/api/v1/runs/${encodeURIComponent(runId)}/steer`, {
      method: "POST",
      body: JSON.stringify({ profileSlug, message }),
    });
  }

  async stopRun(runId: string, profileSlug: string): Promise<void> {
    await this.request(`/api/v1/runs/${encodeURIComponent(runId)}/stop`, {
      method: "POST",
      body: JSON.stringify({ profileSlug }),
    });
  }

  async pauseOrResumeSystem(action: "pause" | "resume"): Promise<void> {
    await this.request(`/api/v1/system/${action}`, { method: "POST" });
  }

  async triggerBackup(): Promise<{ ok: boolean; backupPath: string }> {
    return this.request("/api/v1/system/backup", { method: "POST" });
  }

  async getProjectByChannel(channelId: string): Promise<ProjectContext | null> {
    try {
      return await this.request<ProjectContext>(
        `/api/v1/projects/by-channel/${encodeURIComponent(channelId)}`
      );
    } catch {
      return null;
    }
  }

  async listSessions(profileSlug: string): Promise<Array<Record<string, unknown>>> {
    const data = await this.request<{ sessions: Array<Record<string, unknown>> }>(
      `/api/v1/agents/${encodeURIComponent(profileSlug)}/sessions`
    );
    return data.sessions ?? [];
  }

  async createSession(profileSlug: string, title?: string): Promise<Record<string, unknown>> {
    return this.request(`/api/v1/agents/${encodeURIComponent(profileSlug)}/sessions`, {
      method: "POST",
      body: JSON.stringify({ title }),
    });
  }

  async getSessionMessages(
    profileSlug: string,
    sessionId: string
  ): Promise<Array<{ role: string; content: string; timestamp?: string }>> {
    const data = await this.request<{ messages?: Array<{ role: string; content: string; timestamp?: string }> }>(
      `/api/v1/agents/${encodeURIComponent(profileSlug)}/sessions/${encodeURIComponent(sessionId)}/messages`
    );
    return data.messages ?? [];
  }

  async renameSession(profileSlug: string, sessionId: string, title: string): Promise<void> {
    await this.request(
      `/api/v1/agents/${encodeURIComponent(profileSlug)}/sessions/${encodeURIComponent(sessionId)}`,
      { method: "PATCH", body: JSON.stringify({ title }) }
    );
  }

  async deleteSession(profileSlug: string, sessionId: string): Promise<void> {
    await this.request(
      `/api/v1/agents/${encodeURIComponent(profileSlug)}/sessions/${encodeURIComponent(sessionId)}`,
      { method: "DELETE" }
    );
  }

  async forkSession(profileSlug: string, sessionId: string): Promise<Record<string, unknown>> {
    return this.request(
      `/api/v1/agents/${encodeURIComponent(profileSlug)}/sessions/${encodeURIComponent(sessionId)}/fork`,
      { method: "POST" }
    );
  }

  async listAgentMemory(profileSlug: string): Promise<
    Array<{ name: string; scope: "profile" | "global"; sizeBytes: number; updatedAt: string; content: string }>
  > {
    const data = await this.request<{
      files: Array<{ name: string; scope: "profile" | "global"; sizeBytes: number; updatedAt: string; content: string }>;
    }>(`/api/v1/agents/${encodeURIComponent(profileSlug)}/memory`);
    return data.files ?? [];
  }

  async saveAgentMemory(profileSlug: string, fileName: "MEMORY.md" | "USER.md", content: string): Promise<void> {
    await this.request(`/api/v1/agents/${encodeURIComponent(profileSlug)}/memory`, {
      method: "PUT",
      body: JSON.stringify({ fileName, content }),
    });
  }

  async listArtifacts(profileSlug?: string): Promise<
    Array<{
      id: string;
      name: string;
      scope: "profile" | "global";
      profileSlug: string | null;
      extension: string;
      sizeBytes: number;
      updatedAt: string;
      previewable: boolean;
    }>
  > {
    const q = profileSlug ? `?profile=${encodeURIComponent(profileSlug)}` : "";
    const data = await this.request<{
      artifacts: Array<{
        id: string;
        name: string;
        scope: "profile" | "global";
        profileSlug: string | null;
        extension: string;
        sizeBytes: number;
        updatedAt: string;
        previewable: boolean;
      }>;
    }>(`/api/v1/artifacts${q}`);
    return data.artifacts ?? [];
  }

  async getArtifactContent(artifactId: string): Promise<{ name: string; content: string; extension: string }> {
    return this.request(`/api/v1/artifacts/${encodeURIComponent(artifactId)}`);
  }

  async setChiefOfStaff(profileSlug: string): Promise<void> {
    await this.request("/api/v1/config/chief-of-staff", {
      method: "POST",
      body: JSON.stringify({ profileSlug }),
    });
  }

  async listActiveRuns(): Promise<
    Array<{ runId: string; profileSlug: string; projectId: string | null; status: string; startedAt: string }>
  > {
    const data = await this.request<{
      runs: Array<{ runId: string; profileSlug: string; projectId: string | null; status: string; startedAt: string }>;
    }>("/api/v1/runs/active");
    return data.runs ?? [];
  }

  async patchProject(
    projectId: string,
    patch: Partial<{
      name: string;
      description: string;
      status: "active" | "paused" | "archived";
      priority: "low" | "medium" | "high" | "urgent";
      gitRepoPath: string | null;
      localWorkspacePath: string | null;
      sharepointSiteId: string | null;
      approvalPolicy: "strict" | "standard" | "high_autonomy";
      chiefAgentSlug: string;
    }>
  ): Promise<ProjectContext> {
    const data = await this.request<{ project: ProjectContext }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}`,
      { method: "PATCH", body: JSON.stringify(patch) }
    );
    return data.project;
  }

  async deleteProject(projectId: string): Promise<void> {
    await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}`, { method: "DELETE" });
  }

  async getKanbanTaskDetail(projectId: string, taskId: string): Promise<Record<string, unknown>> {
    return this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks/${encodeURIComponent(taskId)}`
    );
  }

  async commentKanbanTask(projectId: string, taskId: string, comment: string): Promise<void> {
    await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks/${encodeURIComponent(taskId)}/comment`,
      { method: "POST", body: JSON.stringify({ comment }) }
    );
  }

  async assignKanbanTask(projectId: string, taskId: string, assignee: string): Promise<void> {
    await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks/${encodeURIComponent(taskId)}/assign`,
      { method: "POST", body: JSON.stringify({ assignee }) }
    );
  }

  async decomposeKanbanTask(projectId: string, taskId: string): Promise<void> {
    await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks/${encodeURIComponent(taskId)}/decompose`,
      { method: "POST" }
    );
  }

  async listProjectWorktrees(projectId: string): Promise<Array<Record<string, unknown>>> {
    const data = await this.request<{ worktrees?: Array<Record<string, unknown>> }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/worktrees`
    );
    return data.worktrees ?? [];
  }

  async listProjectDiscussions(projectId: string): Promise<
    Array<{
      id: string;
      topic: string;
      participants: string[];
      turns: Array<{ profileSlug: string; output: string }>;
      createdAt: string;
    }>
  > {
    const data = await this.request<{
      discussions: Array<{
        id: string;
        topic: string;
        participants: string[];
        turns: Array<{ profileSlug: string; output: string }>;
        createdAt: string;
      }>;
    }>(`/api/v1/projects/${encodeURIComponent(projectId)}/discussions`);
    return data.discussions ?? [];
  }

  async listSharePointSites(): Promise<Array<{ id: string; displayName: string; webUrl: string }>> {
    const data = await this.request<{ sites?: Array<{ id: string; displayName: string; webUrl: string }> }>(
      "/api/v1/m365/sharepoint/sites"
    );
    return data.sites ?? [];
  }

  async listProjectSharePointFiles(projectId: string): Promise<Array<{ id: string; name: string; webUrl?: string; lastModifiedDateTime?: string }>> {
    const data = await this.request<{ items?: Array<{ id: string; name: string; webUrl?: string; lastModifiedDateTime?: string }> }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/sharepoint`
    );
    return data.items ?? [];
  }

  async publishSharePointDocument(projectId: string, fileName: string, content: string): Promise<void> {
    await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/sharepoint/documents`, {
      method: "POST",
      body: JSON.stringify({ fileName, content }),
    });
  }

  async listPlannerPlans(): Promise<Array<{ id: string; title: string }>> {
    const data = await this.request<{ plans?: Array<{ id: string; title: string }> }>(
      "/api/v1/m365/planner/plans"
    );
    return data.plans ?? [];
  }

  async listPlannerBuckets(planId: string): Promise<Array<{ id: string; name: string }>> {
    const data = await this.request<{ buckets?: Array<{ id: string; name: string }> }>(
      `/api/v1/m365/planner/plans/${encodeURIComponent(planId)}/buckets`
    );
    return data.buckets ?? [];
  }

  async pushKanbanToPlanner(projectId: string, planId: string, bucketId: string, title: string, kanbanTaskId: string): Promise<void> {
    await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/planner/push`, {
      method: "POST",
      body: JSON.stringify({ planId, bucketId, title, kanbanTaskId }),
    });
  }

  async listUpcomingCalendar(): Promise<Array<{ id: string; subject: string; start?: { dateTime: string }; webLink?: string }>> {
    const data = await this.request<{ events?: Array<{ id: string; subject: string; start?: { dateTime: string }; webLink?: string }> }>(
      "/api/v1/m365/calendar/upcoming"
    );
    return data.events ?? [];
  }

  async createOutlookDraft(projectId: string, subject: string, body: string, toRecipients: string[]): Promise<void> {
    await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/outlook/draft`, {
      method: "POST",
      body: JSON.stringify({ subject, body, toRecipients }),
    });
  }

  async listPrincipals(): Promise<
    Array<{ entraOid: string; tenantId: string; displayName: string; email: string; role: string; createdAt: string }>
  > {
    const data = await this.request<{
      principals: Array<{ entraOid: string; tenantId: string; displayName: string; email: string; role: string; createdAt: string }>;
    }>("/api/v1/principals");
    return data.principals ?? [];
  }

  async upsertPrincipal(payload: {
    entraOid: string;
    displayName: string;
    email: string;
    role: "owner" | "collaborator" | "viewer";
  }): Promise<void> {
    await this.request("/api/v1/principals", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async deletePrincipal(oid: string): Promise<void> {
    await this.request(`/api/v1/principals/${encodeURIComponent(oid)}`, { method: "DELETE" });
  }

  async testProactivePing(): Promise<{ ok: boolean; conversationId: string }> {
    return this.request("/api/v1/teams/test-proactive", { method: "POST" });
  }

  async clarifyRun(runId: string, profileSlug: string, answer: string): Promise<void> {
    await this.request(`/api/v1/runs/${encodeURIComponent(runId)}/clarify`, {
      method: "POST",
      body: JSON.stringify({ profileSlug, answer }),
    });
  }

  async transitionKanbanTask(
    projectId: string,
    taskId: string,
    action: "complete" | "block" | "unblock" | "request-review"
  ): Promise<void> {
    await this.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/kanban/tasks/${encodeURIComponent(taskId)}/${action}`,
      { method: "POST" }
    );
  }

  async launchKanbanSwarm(projectId: string, goal: string): Promise<void> {
    await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/kanban/swarm`, {
      method: "POST",
      body: JSON.stringify({ goal }),
    });
  }

  async createJob(payload: {
    profileSlug?: string;
    name: string;
    schedule: string;
    prompt: string;
  }): Promise<void> {
    await this.request("/api/v1/jobs", { method: "POST", body: JSON.stringify(payload) });
  }

  async deleteJob(jobId: string, profile?: string): Promise<void> {
    const q = profile ? `?profile=${encodeURIComponent(profile)}` : "";
    await this.request(`/api/v1/jobs/${encodeURIComponent(jobId)}${q}`, { method: "DELETE" });
  }

  async listSkills(profileSlug?: string): Promise<SkillDto[]> {
    const q = profileSlug ? `?profile=${encodeURIComponent(profileSlug)}` : "";
    const data = await this.request<{ skills: SkillDto[] }>(`/api/v1/skills${q}`);
    return data.skills;
  }

  async getSkillDetail(
    skillSlug: string,
    profileSlug?: string
  ): Promise<{ slug: string; scope: "global" | "profile"; content: string }> {
    const q = profileSlug ? `?profile=${encodeURIComponent(profileSlug)}` : "";
    return this.request(`/api/v1/skills/${encodeURIComponent(skillSlug)}${q}`);
  }

  async listToolsets(profileSlug: string): Promise<ToolsetDto[]> {
    const data = await this.request<{ data?: ToolsetDto[] }>(
      `/api/v1/agents/${encodeURIComponent(profileSlug)}/toolsets`
    );
    return data.data ?? [];
  }

  async subscribeSystemEvents(
    onEvent: (type: string) => void,
    signal: AbortSignal
  ): Promise<void> {
    const token = await this.getToken();
    const headers: Record<string, string> = { Accept: "text/event-stream" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${this.baseUrl}/api/v1/events`, { headers, signal });
    if (!res.ok || !res.body) return;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const frames = buf.split(/\r?\n\r?\n/);
        buf = frames.pop() ?? "";
        for (const frame of frames) {
          const evLine = frame.split(/\r?\n/).find((l) => l.startsWith("event:"));
          if (evLine) onEvent(evLine.slice(6).trim());
        }
      }
    } finally {
      reader.releaseLock();
    }
  }
}
