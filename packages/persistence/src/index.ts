import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync, backup } from "node:sqlite";
import type {
  ApprovalRequest,
  ApprovalRiskLevel,
  ApprovalStatus,
  ProjectContext,
} from "@hermes365/contracts";

export interface ConversationMapping {
  conversationId: string;
  channelId: string | null;
  tenantId: string;
  serviceUrl: string;
  conversationRefJson: string;
  hermesSessionKey: string;
  activeProfileSlug: string;
  projectId: string | null;
  updatedAt: string;
}

export interface AuditEventInput {
  correlationId: string;
  actorOid: string;
  tenantId: string;
  projectId?: string | null;
  action: string;
  target: string;
  approvalId?: string | null;
  outcome: "allowed" | "denied" | "error";
  metadata?: Record<string, unknown>;
}

export interface AuditEventRecord {
  id: string;
  correlationId: string;
  actorOid: string;
  tenantId: string;
  projectId: string | null;
  action: string;
  target: string;
  approvalId: string | null;
  outcome: "allowed" | "denied" | "error";
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ProjectDecisionRecord {
  id: string;
  projectId: string;
  title: string;
  rationale: string;
  sourceUrl: string | null;
  recordedByOid: string;
  createdAt: string;
}

export interface CreateApprovalInput {
  id?: string;
  runId: string;
  profileSlug: string;
  projectId?: string | null;
  actionType: string;
  summary: string;
  resourceTarget: string;
  riskLevel: ApprovalRiskLevel;
  payloadHash: string;
  nonce: string;
  requestedBy: string;
  ttlSeconds: number;
}

export interface DecideApprovalInput {
  id: string;
  nonce: string;
  expectedPayloadHash?: string;
  decision: "approved" | "denied";
  decidedByOid: string;
  reason?: string;
}

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "initial_schema",
    sql: `
      CREATE TABLE IF NOT EXISTS principals (
        entra_oid TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        display_name TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL CHECK (role IN ('owner', 'collaborator', 'viewer')),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        priority TEXT NOT NULL DEFAULT 'medium',
        hermes_project_slug TEXT,
        hermes_kanban_board TEXT,
        teams_channel_id TEXT UNIQUE,
        teams_team_id TEXT,
        local_workspace_path TEXT,
        git_repo_path TEXT,
        sharepoint_site_id TEXT,
        approval_policy TEXT NOT NULL DEFAULT 'standard',
        chief_agent_slug TEXT NOT NULL DEFAULT 'chief-of-staff',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS project_memberships (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        principal_oid TEXT NOT NULL REFERENCES principals(entra_oid) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('owner', 'collaborator', 'viewer')),
        created_at TEXT NOT NULL,
        PRIMARY KEY (project_id, principal_oid)
      );

      CREATE TABLE IF NOT EXISTS conversation_mappings (
        conversation_id TEXT PRIMARY KEY,
        channel_id TEXT,
        tenant_id TEXT NOT NULL,
        service_url TEXT NOT NULL,
        conversation_ref_json TEXT NOT NULL,
        hermes_session_key TEXT NOT NULL,
        active_profile_slug TEXT NOT NULL,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS processed_activities (
        activity_id TEXT PRIMARY KEY,
        received_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS approval_requests (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        profile_slug TEXT NOT NULL,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        action_type TEXT NOT NULL,
        summary TEXT NOT NULL,
        resource_target TEXT NOT NULL,
        risk_level TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        nonce TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'expired')),
        requested_by TEXT NOT NULL,
        decided_by_oid TEXT,
        decision_reason TEXT,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        decided_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_approval_status_expires
        ON approval_requests(status, expires_at);

      CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY,
        correlation_id TEXT NOT NULL,
        actor_oid TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        project_id TEXT,
        action TEXT NOT NULL,
        target TEXT NOT NULL,
        approval_id TEXT,
        outcome TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied', 'error')),
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_audit_created_at
        ON audit_events(created_at DESC);
    `,
  },
  {
    version: 2,
    name: "project_decisions",
    sql: `
      CREATE TABLE IF NOT EXISTS project_decisions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        rationale TEXT NOT NULL,
        source_url TEXT,
        recorded_by_oid TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_decisions_project
        ON project_decisions(project_id, created_at DESC);
    `,
  },
  {
    version: 3,
    name: "card_tracking_planner_and_active_runs",
    sql: `
      ALTER TABLE approval_requests ADD COLUMN teams_activity_id TEXT;
      ALTER TABLE approval_requests ADD COLUMN teams_conversation_id TEXT;
      ALTER TABLE approval_requests ADD COLUMN teams_service_url TEXT;

      CREATE TABLE IF NOT EXISTS planner_task_mappings (
        kanban_task_id TEXT PRIMARY KEY,
        planner_task_id TEXT NOT NULL,
        plan_id TEXT NOT NULL,
        bucket_id TEXT NOT NULL,
        pushed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS active_runs (
        run_id TEXT PRIMARY KEY,
        profile_slug TEXT NOT NULL,
        project_id TEXT,
        status TEXT NOT NULL DEFAULT 'running',
        started_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 4,
    name: "app_settings_and_project_discussions",
    sql: `
      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS project_discussions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        topic TEXT NOT NULL,
        participants_json TEXT NOT NULL,
        turns_json TEXT NOT NULL,
        created_by_oid TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_discussions_project
        ON project_discussions(project_id, created_at DESC);
    `,
  },
];

export class Hermes365Store {
  private readonly db: DatabaseSync;

  constructor(private readonly dbPath: string) {
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.runMigrations();
  }

  private runMigrations(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = this.db
      .prepare("SELECT version FROM schema_migrations")
      .all() as Array<{ version: number }>;
    const applied = new Set(appliedRows.map((r) => r.version));

    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      this.db.exec("BEGIN");
      try {
        this.db.exec(migration.sql);
        this.db
          .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
          .run(migration.version, migration.name, new Date().toISOString());
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    }
  }

  /**
   * Atomically claims an inbound Teams activity ID.
   * Returns true if this is the first time seeing the activity; false on duplicate/replay.
   */
  claimActivityId(activityId: string): boolean {
    const result = this.db
      .prepare("INSERT OR IGNORE INTO processed_activities (activity_id, received_at) VALUES (?, ?)")
      .run(activityId, new Date().toISOString());
    return Number(result.changes) === 1;
  }

  upsertConversationMapping(mapping: Omit<ConversationMapping, "updatedAt">): ConversationMapping {
    const updatedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO conversation_mappings (
          conversation_id, channel_id, tenant_id, service_url,
          conversation_ref_json, hermes_session_key, active_profile_slug, project_id, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(conversation_id) DO UPDATE SET
          channel_id = excluded.channel_id,
          tenant_id = excluded.tenant_id,
          service_url = excluded.service_url,
          conversation_ref_json = excluded.conversation_ref_json,
          hermes_session_key = excluded.hermes_session_key,
          active_profile_slug = excluded.active_profile_slug,
          project_id = excluded.project_id,
          updated_at = excluded.updated_at`
      )
      .run(
        mapping.conversationId,
        mapping.channelId,
        mapping.tenantId,
        mapping.serviceUrl,
        mapping.conversationRefJson,
        mapping.hermesSessionKey,
        mapping.activeProfileSlug,
        mapping.projectId,
        updatedAt
      );
    return { ...mapping, updatedAt };
  }

  getConversationMapping(conversationId: string): ConversationMapping | null {
    const row = this.db
      .prepare("SELECT * FROM conversation_mappings WHERE conversation_id = ?")
      .get(conversationId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      conversationId: String(row.conversation_id),
      channelId: row.channel_id ? String(row.channel_id) : null,
      tenantId: String(row.tenant_id),
      serviceUrl: String(row.service_url),
      conversationRefJson: String(row.conversation_ref_json),
      hermesSessionKey: String(row.hermes_session_key),
      activeProfileSlug: String(row.active_profile_slug),
      projectId: row.project_id ? String(row.project_id) : null,
      updatedAt: String(row.updated_at),
    };
  }

  createApprovalRequest(input: CreateApprovalInput): ApprovalRequest {
    const now = new Date();
    const id = input.id ?? randomUUID();
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + input.ttlSeconds * 1000).toISOString();

    this.db
      .prepare(
        `INSERT INTO approval_requests (
          id, run_id, profile_slug, project_id, action_type, summary, resource_target,
          risk_level, payload_hash, nonce, status, requested_by, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
      )
      .run(
        id,
        input.runId,
        input.profileSlug,
        input.projectId ?? null,
        input.actionType,
        input.summary,
        input.resourceTarget,
        input.riskLevel,
        input.payloadHash,
        input.nonce,
        input.requestedBy,
        expiresAt,
        createdAt
      );

    return {
      id,
      runId: input.runId,
      profileSlug: input.profileSlug,
      projectId: input.projectId ?? null,
      actionType: input.actionType,
      summary: input.summary,
      resourceTarget: input.resourceTarget,
      riskLevel: input.riskLevel,
      payloadHash: input.payloadHash,
      nonce: input.nonce,
      status: "pending",
      requestedBy: input.requestedBy,
      decidedByOid: null,
      decisionReason: null,
      expiresAt,
      createdAt,
      decidedAt: null,
    };
  }

  getApprovalRequest(id: string): ApprovalRequest | null {
    const row = this.db
      .prepare("SELECT * FROM approval_requests WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapApprovalRow(row) : null;
  }

  listPendingApprovals(projectId?: string): ApprovalRequest[] {
    const now = new Date().toISOString();
    // Expire stale pending requests first
    this.db
      .prepare("UPDATE approval_requests SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?")
      .run(now);

    const rows = projectId
      ? (this.db
          .prepare(
            "SELECT * FROM approval_requests WHERE status = 'pending' AND project_id = ? ORDER BY created_at DESC"
          )
          .all(projectId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare("SELECT * FROM approval_requests WHERE status = 'pending' ORDER BY created_at DESC")
          .all() as Array<Record<string, unknown>>);

    return rows.map((r) => this.mapApprovalRow(r));
  }

  /**
   * Atomically transitions a pending approval request using single-use nonce and expiration guard.
   * Returns updated ApprovalRequest on success, or null if invalid nonce, expired, or already decided.
   */
  decideApprovalAtomic(input: DecideApprovalInput): ApprovalRequest | null {
    const now = new Date().toISOString();
    const sql = input.expectedPayloadHash
      ? `UPDATE approval_requests
         SET status = ?, decided_by_oid = ?, decision_reason = ?, decided_at = ?
         WHERE id = ? AND nonce = ? AND payload_hash = ? AND status = 'pending' AND expires_at > ?`
      : `UPDATE approval_requests
         SET status = ?, decided_by_oid = ?, decision_reason = ?, decided_at = ?
         WHERE id = ? AND nonce = ? AND status = 'pending' AND expires_at > ?`;

    const params = input.expectedPayloadHash
      ? [
          input.decision,
          input.decidedByOid,
          input.reason ?? null,
          now,
          input.id,
          input.nonce,
          input.expectedPayloadHash,
          now,
        ]
      : [
          input.decision,
          input.decidedByOid,
          input.reason ?? null,
          now,
          input.id,
          input.nonce,
          now,
        ];

    const res = this.db.prepare(sql).run(...params);
    if (Number(res.changes) !== 1) return null;
    return this.getApprovalRequest(input.id);
  }

  upsertProject(project: ProjectContext): ProjectContext {
    this.db
      .prepare(
        `INSERT INTO projects (
          id, slug, name, description, status, priority,
          hermes_project_slug, hermes_kanban_board, teams_channel_id, teams_team_id,
          local_workspace_path, git_repo_path, sharepoint_site_id,
          approval_policy, chief_agent_slug, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          status = excluded.status,
          priority = excluded.priority,
          hermes_project_slug = excluded.hermes_project_slug,
          hermes_kanban_board = excluded.hermes_kanban_board,
          teams_channel_id = excluded.teams_channel_id,
          teams_team_id = excluded.teams_team_id,
          local_workspace_path = excluded.local_workspace_path,
          git_repo_path = excluded.git_repo_path,
          sharepoint_site_id = excluded.sharepoint_site_id,
          approval_policy = excluded.approval_policy,
          chief_agent_slug = excluded.chief_agent_slug,
          updated_at = excluded.updated_at`
      )
      .run(
        project.id,
        project.slug,
        project.name,
        project.description,
        project.status,
        project.priority,
        project.hermesProjectSlug,
        project.hermesKanbanBoard,
        project.teamsChannelId,
        project.teamsTeamId,
        project.localWorkspacePath,
        project.gitRepoPath,
        project.sharepointSiteId,
        project.approvalPolicy,
        project.chiefAgentSlug,
        project.createdAt,
        project.updatedAt
      );
    return project;
  }

  getProjectByTeamsChannel(channelId: string): ProjectContext | null {
    const row = this.db
      .prepare("SELECT * FROM projects WHERE teams_channel_id = ?")
      .get(channelId) as Record<string, unknown> | undefined;
    return row ? this.mapProjectRow(row) : null;
  }

  listProjects(): ProjectContext[] {
    const rows = this.db
      .prepare("SELECT * FROM projects ORDER BY updated_at DESC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapProjectRow(r));
  }

  appendAuditEvent(event: AuditEventInput): AuditEventRecord {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const metadata = event.metadata ?? {};
    this.db
      .prepare(
        `INSERT INTO audit_events (
          id, correlation_id, actor_oid, tenant_id, project_id,
          action, target, approval_id, outcome, metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        event.correlationId,
        event.actorOid,
        event.tenantId,
        event.projectId ?? null,
        event.action,
        event.target,
        event.approvalId ?? null,
        event.outcome,
        JSON.stringify(metadata),
        createdAt
      );
    return {
      id,
      correlationId: event.correlationId,
      actorOid: event.actorOid,
      tenantId: event.tenantId,
      projectId: event.projectId ?? null,
      action: event.action,
      target: event.target,
      approvalId: event.approvalId ?? null,
      outcome: event.outcome,
      metadata,
      createdAt,
    };
  }

  listAuditEvents(limit = 100): AuditEventRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM audit_events ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      correlationId: String(row.correlation_id),
      actorOid: String(row.actor_oid),
      tenantId: String(row.tenant_id),
      projectId: row.project_id ? String(row.project_id) : null,
      action: String(row.action),
      target: String(row.target),
      approvalId: row.approval_id ? String(row.approval_id) : null,
      outcome: row.outcome as "allowed" | "denied" | "error",
      metadata: JSON.parse(String(row.metadata_json || "{}")) as Record<string, unknown>,
      createdAt: String(row.created_at),
    }));
  }

  recordDecision(input: {
    projectId: string;
    title: string;
    rationale: string;
    sourceUrl?: string | null;
    recordedByOid: string;
  }): ProjectDecisionRecord {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO project_decisions (id, project_id, title, rationale, source_url, recorded_by_oid, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.projectId,
        input.title,
        input.rationale,
        input.sourceUrl ?? null,
        input.recordedByOid,
        createdAt
      );
    return {
      id,
      projectId: input.projectId,
      title: input.title,
      rationale: input.rationale,
      sourceUrl: input.sourceUrl ?? null,
      recordedByOid: input.recordedByOid,
      createdAt,
    };
  }

  listDecisions(projectId: string): ProjectDecisionRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM project_decisions WHERE project_id = ? ORDER BY created_at DESC")
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      title: String(row.title),
      rationale: String(row.rationale),
      sourceUrl: row.source_url ? String(row.source_url) : null,
      recordedByOid: String(row.recorded_by_oid),
      createdAt: String(row.created_at),
    }));
  }

  attachTeamsCardToApproval(params: {
    approvalId: string;
    activityId: string;
    conversationId: string;
    serviceUrl: string;
  }): void {
    this.db
      .prepare(
        `UPDATE approval_requests
         SET teams_activity_id = ?, teams_conversation_id = ?, teams_service_url = ?
         WHERE id = ?`
      )
      .run(params.activityId, params.conversationId, params.serviceUrl, params.approvalId);
  }

  getApprovalTeamsRef(approvalId: string): {
    activityId: string;
    conversationId: string;
    serviceUrl: string;
  } | null {
    const row = this.db
      .prepare(
        "SELECT teams_activity_id, teams_conversation_id, teams_service_url FROM approval_requests WHERE id = ?"
      )
      .get(approvalId) as Record<string, unknown> | undefined;
    if (!row?.teams_activity_id || !row.teams_conversation_id || !row.teams_service_url) {
      return null;
    }
    return {
      activityId: String(row.teams_activity_id),
      conversationId: String(row.teams_conversation_id),
      serviceUrl: String(row.teams_service_url),
    };
  }

  getPlannerMapping(kanbanTaskId: string): {
    kanbanTaskId: string;
    plannerTaskId: string;
    planId: string;
    bucketId: string;
    pushedAt: string;
  } | null {
    const row = this.db
      .prepare("SELECT * FROM planner_task_mappings WHERE kanban_task_id = ?")
      .get(kanbanTaskId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      kanbanTaskId: String(row.kanban_task_id),
      plannerTaskId: String(row.planner_task_id),
      planId: String(row.plan_id),
      bucketId: String(row.bucket_id),
      pushedAt: String(row.pushed_at),
    };
  }

  savePlannerMapping(mapping: {
    kanbanTaskId: string;
    plannerTaskId: string;
    planId: string;
    bucketId: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO planner_task_mappings (kanban_task_id, planner_task_id, plan_id, bucket_id, pushed_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(kanban_task_id) DO UPDATE SET
           planner_task_id = excluded.planner_task_id,
           pushed_at = excluded.pushed_at`
      )
      .run(
        mapping.kanbanTaskId,
        mapping.plannerTaskId,
        mapping.planId,
        mapping.bucketId,
        new Date().toISOString()
      );
  }

  trackActiveRun(run: { runId: string; profileSlug: string; projectId?: string | null; status?: string }): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO active_runs (run_id, profile_slug, project_id, status, started_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(run_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`
      )
      .run(run.runId, run.profileSlug, run.projectId ?? null, run.status ?? "running", now, now);
  }

  removeActiveRun(runId: string): void {
    this.db.prepare("DELETE FROM active_runs WHERE run_id = ?").run(runId);
  }

  listActiveRuns(): Array<{ runId: string; profileSlug: string; projectId: string | null; status: string }> {
    const rows = this.db
      .prepare("SELECT run_id, profile_slug, project_id, status FROM active_runs ORDER BY started_at DESC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      runId: String(r.run_id),
      profileSlug: String(r.profile_slug),
      projectId: r.project_id ? String(r.project_id) : null,
      status: String(r.status),
    }));
  }

  archiveProject(projectId: string): boolean {
    const res = this.db
      .prepare("UPDATE projects SET status = 'archived', updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), projectId);
    return Number(res.changes) === 1;
  }

  listPrincipals(): Array<{
    entraOid: string;
    tenantId: string;
    displayName: string;
    email: string;
    role: "owner" | "collaborator" | "viewer";
    createdAt: string;
  }> {
    const rows = this.db
      .prepare("SELECT * FROM principals ORDER BY created_at ASC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      entraOid: String(r.entra_oid),
      tenantId: String(r.tenant_id),
      displayName: String(r.display_name ?? ""),
      email: String(r.email ?? ""),
      role: r.role as "owner" | "collaborator" | "viewer",
      createdAt: String(r.created_at),
    }));
  }

  upsertPrincipal(p: {
    entraOid: string;
    tenantId: string;
    displayName: string;
    email: string;
    role: "owner" | "collaborator" | "viewer";
  }): void {
    this.db
      .prepare(
        `INSERT INTO principals (entra_oid, tenant_id, display_name, email, role, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(entra_oid) DO UPDATE SET
           display_name = excluded.display_name,
           email = excluded.email,
           role = excluded.role`
      )
      .run(p.entraOid, p.tenantId, p.displayName, p.email, p.role, new Date().toISOString());
  }

  deletePrincipal(entraOid: string): boolean {
    const res = this.db.prepare("DELETE FROM principals WHERE entra_oid = ?").run(entraOid);
    return Number(res.changes) === 1;
  }

  getSetting(key: string): string | null {
    const row = this.db
      .prepare("SELECT value FROM app_settings WHERE key = ?")
      .get(key) as { value?: unknown } | undefined;
    return row?.value !== undefined ? String(row.value) : null;
  }

  setSetting(key: string, value: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, value, now);
  }

  saveProjectDiscussion(input: {
    projectId: string;
    topic: string;
    participants: string[];
    turns: Array<{ profileSlug: string; output: string }>;
    createdByOid: string;
  }): {
    id: string;
    projectId: string;
    topic: string;
    participants: string[];
    turns: Array<{ profileSlug: string; output: string }>;
    createdByOid: string;
    createdAt: string;
  } {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO project_discussions (id, project_id, topic, participants_json, turns_json, created_by_oid, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.projectId,
        input.topic,
        JSON.stringify(input.participants),
        JSON.stringify(input.turns),
        input.createdByOid,
        createdAt
      );
    return { id, ...input, createdAt };
  }

  listProjectDiscussions(projectId: string): Array<{
    id: string;
    projectId: string;
    topic: string;
    participants: string[];
    turns: Array<{ profileSlug: string; output: string }>;
    createdByOid: string;
    createdAt: string;
  }> {
    const rows = this.db
      .prepare("SELECT * FROM project_discussions WHERE project_id = ? ORDER BY created_at DESC LIMIT 30")
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      topic: String(row.topic),
      participants: JSON.parse(String(row.participants_json || "[]")) as string[],
      turns: JSON.parse(String(row.turns_json || "[]")) as Array<{ profileSlug: string; output: string }>,
      createdByOid: String(row.created_by_oid),
      createdAt: String(row.created_at),
    }));
  }

  listLatestConversationMapping(): {
    conversationId: string;
    serviceUrl: string;
    conversationRef: Record<string, unknown>;
  } | null {
    const row = this.db
      .prepare("SELECT conversation_id, service_url, conversation_ref_json FROM conversation_mappings ORDER BY updated_at DESC LIMIT 1")
      .get() as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      conversationId: String(row.conversation_id),
      serviceUrl: String(row.service_url),
      conversationRef: JSON.parse(String(row.conversation_ref_json || "{}")) as Record<string, unknown>,
    };
  }

  async backupTo(destinationPath: string): Promise<void> {
    mkdirSync(dirname(destinationPath), { recursive: true });
    await backup(this.db, destinationPath);
  }

  close(): void {
    this.db.close();
  }

  private mapApprovalRow(row: Record<string, unknown>): ApprovalRequest {
    return {
      id: String(row.id),
      runId: String(row.run_id),
      profileSlug: String(row.profile_slug),
      projectId: row.project_id ? String(row.project_id) : null,
      actionType: String(row.action_type),
      summary: String(row.summary),
      resourceTarget: String(row.resource_target),
      riskLevel: row.risk_level as ApprovalRiskLevel,
      payloadHash: String(row.payload_hash),
      nonce: String(row.nonce),
      status: row.status as ApprovalStatus,
      requestedBy: String(row.requested_by),
      decidedByOid: row.decided_by_oid ? String(row.decided_by_oid) : null,
      decisionReason: row.decision_reason ? String(row.decision_reason) : null,
      expiresAt: String(row.expires_at),
      createdAt: String(row.created_at),
      decidedAt: row.decided_at ? String(row.decided_at) : null,
    };
  }

  private mapProjectRow(row: Record<string, unknown>): ProjectContext {
    return {
      id: String(row.id),
      slug: String(row.slug),
      name: String(row.name),
      description: String(row.description ?? ""),
      status: row.status as ProjectContext["status"],
      priority: row.priority as ProjectContext["priority"],
      hermesProjectSlug: row.hermes_project_slug ? String(row.hermes_project_slug) : null,
      hermesKanbanBoard: row.hermes_kanban_board ? String(row.hermes_kanban_board) : null,
      teamsChannelId: row.teams_channel_id ? String(row.teams_channel_id) : null,
      teamsTeamId: row.teams_team_id ? String(row.teams_team_id) : null,
      localWorkspacePath: row.local_workspace_path ? String(row.local_workspace_path) : null,
      gitRepoPath: row.git_repo_path ? String(row.git_repo_path) : null,
      sharepointSiteId: row.sharepoint_site_id ? String(row.sharepoint_site_id) : null,
      approvalPolicy: row.approval_policy as ProjectContext["approvalPolicy"],
      chiefAgentSlug: String(row.chief_agent_slug ?? "chief-of-staff"),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }
}
