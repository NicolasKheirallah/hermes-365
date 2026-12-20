import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { DatabaseSync, backup } from "node:sqlite";
import type { ApprovalRequest, ApprovalRiskLevel, ApprovalStatus, ProjectContext } from "@hermes365/contracts";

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

/**
 * Persisted Teams-delivery intent for a tracked run whose bot stream ended
 * in a suspended (awaiting-decision) state past the inline poll bound.
 * Stored on the active_runs row so terminal cleanup (row deletion) and
 * intent clearing share one lifecycle.
 */
export interface SuspendedDeliveryIntent {
  runId: string;
  profileSlug: string;
  projectId: string | null;
  conversationId: string;
  serviceUrl: string;
  accumulatedText: string;
  /** Failed delivery attempts since the intent was recorded (give-up guard). */
  deliveryAttempts: number;
  /** When the intent was recorded (TTL guard); null for pre-v9 rows. */
  recordedAt: string | null;
  /** Row last-update time; TTL fallback for pre-v9 rows without recordedAt. */
  updatedAt: string;
}

/**
 * Persisted project-proposal nonce record. Only the SHA-256 hash of the
 * card nonce is stored; approval consumes it single-use within its TTL.
 */
export interface ProjectProposalRecord {
  id: string;
  slug: string;
  nonceHash: string;
  createdAt: string;
  expiresAt: string;
  consumedAt: string | null;
  /** Issued payload binding (null on pre-v11 rows): approval must match. */
  name: string | null;
  objectives: string | null;
  /** Recommended agents bound at issuance (authoritative at approval). */
  recommendedAgents: string[];
  /** Teams activity ref for in-place card updates (conflict/problem notices). */
  conversationId: string | null;
  serviceUrl: string | null;
  activityId: string | null;
}

export type ConsumeProjectProposalResult =
  | { ok: true; proposal: ProjectProposalRecord }
  | { ok: false; reason: "not_found" | "mismatch" | "expired" | "already_used" };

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
  /** Gateway approval.request identity (request_id / prompt_id), when emitted. */
  gatewayRequestId?: string | null;
  gatewayChoices?: string[];
  executionGeneration?: number | null;
  /** Redacted flagged command/description (gateway-redacted for egress). */
  command?: string | null;
  description?: string | null;
}

export interface DecideApprovalInput {
  id: string;
  nonce: string;
  expectedPayloadHash?: string;
  decision: "approved" | "denied";
  decidedByOid: string;
  reason?: string;
  /** Gateway scope chosen by the decider (once|session|always|deny). */
  choice?: "once" | "session" | "always" | "deny";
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
  {
    version: 5,
    name: "approval_forwarding_outbox_and_audit_append_only",
    sql: `
      ALTER TABLE approval_requests ADD COLUMN forwarding_status TEXT NOT NULL DEFAULT 'forwarded';
      ALTER TABLE approval_requests ADD COLUMN forwarded_at TEXT;
      ALTER TABLE approval_requests ADD COLUMN forward_attempts INTEGER NOT NULL DEFAULT 0;

      CREATE INDEX IF NOT EXISTS idx_approval_forwarding
        ON approval_requests(forwarding_status, status);

      CREATE TRIGGER IF NOT EXISTS audit_events_no_update
      BEFORE UPDATE ON audit_events
      BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;

      CREATE TRIGGER IF NOT EXISTS audit_events_no_delete
      BEFORE DELETE ON audit_events
      BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;
    `,
  },
  {
    version: 6,
    name: "discussion_synthesis",
    sql: `
      ALTER TABLE project_discussions ADD COLUMN synthesis TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    version: 7,
    name: "approval_forwarding_backoff",
    sql: `
      ALTER TABLE approval_requests ADD COLUMN next_forward_at TEXT;
    `,
  },
  {
    version: 8,
    name: "suspended_delivery_intent",
    sql: `
      ALTER TABLE active_runs ADD COLUMN delivery_conversation_id TEXT;
      ALTER TABLE active_runs ADD COLUMN delivery_service_url TEXT;
      ALTER TABLE active_runs ADD COLUMN delivery_accumulated_text TEXT;
    `,
  },
  {
    version: 9,
    name: "suspended_delivery_attempts",
    sql: `
      ALTER TABLE active_runs ADD COLUMN delivery_attempts INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE active_runs ADD COLUMN delivery_recorded_at TEXT;
    `,
  },
  {
    version: 10,
    name: "project_proposals",
    sql: `
      CREATE TABLE IF NOT EXISTS project_proposals (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL,
        nonce_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        consumed_at TEXT
      );
    `,
  },
  {
    version: 11,
    name: "project_proposal_payload",
    sql: `
      ALTER TABLE project_proposals ADD COLUMN name TEXT;
      ALTER TABLE project_proposals ADD COLUMN objectives TEXT;
    `,
  },
  {
    version: 12,
    name: "project_proposal_agents_ref",
    sql: `
      ALTER TABLE project_proposals ADD COLUMN recommended_agents TEXT;
      ALTER TABLE project_proposals ADD COLUMN conversation_id TEXT;
      ALTER TABLE project_proposals ADD COLUMN service_url TEXT;
      ALTER TABLE project_proposals ADD COLUMN activity_id TEXT;
    `,
  },
  {
    version: 13,
    name: "token_usage_ledger",
    sql: `
      CREATE TABLE IF NOT EXISTS token_usage_runs (
        run_id TEXT PRIMARY KEY,
        profile_slug TEXT NOT NULL,
        project_id TEXT,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cache_write_tokens INTEGER NOT NULL DEFAULT 0,
        reasoning_tokens INTEGER NOT NULL DEFAULT 0,
        recorded_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_token_usage_runs_project ON token_usage_runs(project_id);
    `,
  },
  {
    version: 14,
    name: "project_planner_plan_binding",
    sql: `ALTER TABLE projects ADD COLUMN planner_plan_id TEXT;`,
  },
  {
    version: 15,
    name: "token_usage_model",
    sql: `ALTER TABLE token_usage_runs ADD COLUMN model TEXT;`,
  },
  {
    // Gateway approval identity (v0.23.1 approval.request): answering a
    // canonical-authority prompt requires {request_id, execution_generation,
    // choice}; persist all three plus the decider's chosen scope.
    version: 16,
    name: "approval_gateway_identity",
    sql: `
      ALTER TABLE approval_requests ADD COLUMN gateway_request_id TEXT;
      ALTER TABLE approval_requests ADD COLUMN gateway_choices_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE approval_requests ADD COLUMN execution_generation INTEGER;
      ALTER TABLE approval_requests ADD COLUMN decision_choice TEXT;
    `,
  },
  {
    // Redacted flagged command/description so deciders see what they are
    // approving (gateway redacts before egress on approval.request).
    version: 17,
    name: "approval_command_description",
    sql: `
      ALTER TABLE approval_requests ADD COLUMN command TEXT;
      ALTER TABLE approval_requests ADD COLUMN description TEXT;
    `,
  },
  {
    version: 18,
    name: "graph_subscriptions_and_bot_feedback",
    sql: `
      CREATE TABLE IF NOT EXISTS graph_subscriptions (
        subscription_id TEXT PRIMARY KEY,
        resource TEXT NOT NULL,
        change_type TEXT NOT NULL,
        client_state_hash TEXT NOT NULL,
        expiration_date_time TEXT NOT NULL,
        delta_link TEXT,
        project_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bot_feedback (
        id TEXT PRIMARY KEY,
        activity_id TEXT NOT NULL,
        reaction TEXT NOT NULL,
        comment TEXT NOT NULL DEFAULT '',
        actor_oid TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bot_feedback_created_at ON bot_feedback(created_at);
    `,
  },
];

export interface GraphSubscriptionRecord {
  subscriptionId: string;
  resource: string;
  changeType: string;
  clientStateHash: string;
  expirationDateTime: string;
  deltaLink: string | null;
  projectId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BotFeedbackRecord {
  id: string;
  activityId: string;
  reaction: string;
  comment: string;
  actorOid: string;
  createdAt: string;
}

export interface TokenUsageRunRow {
  runId: string;
  profileSlug: string;
  projectId: string | null;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  recordedAt: string;
}

function mapTokenUsageRunRow(r: Record<string, unknown>): TokenUsageRunRow {
  return {
    runId: String(r.run_id),
    profileSlug: String(r.profile_slug),
    projectId: r.project_id ? String(r.project_id) : null,
    model: r.model ? String(r.model) : null,
    inputTokens: Number(r.input_tokens ?? 0),
    outputTokens: Number(r.output_tokens ?? 0),
    totalTokens: Number(r.total_tokens ?? 0),
    cacheReadTokens: Number(r.cache_read_tokens ?? 0),
    cacheWriteTokens: Number(r.cache_write_tokens ?? 0),
    reasoningTokens: Number(r.reasoning_tokens ?? 0),
    recordedAt: String(r.recorded_at),
  };
}

/**
 * Corrupt-row-tolerant JSON parsing for persisted blobs (audit ARCH-10): one
 * damaged row (manual DB edit, imperfect restore) must degrade that field,
 * not throw through the whole list query. Rows are self-written, so this is
 * defence in depth for the staged-restore flow.
 */
function safeJsonParseObject(raw: unknown): Record<string, unknown> {
  try {
    const parsed = JSON.parse(String(raw || "{}")) as unknown;
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function safeJsonParseArray<T>(raw: unknown): T[] {
  try {
    const parsed = JSON.parse(String(raw || "[]")) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/** Parameterised WHERE builder for audit listing/count (fixed clause strings only). */
function buildAuditWhereClause(filters?: { action?: string; outcome?: string; actorOid?: string; sinceIso?: string }): {
  clause: string;
  params: string[];
} {
  const clauses: string[] = [];
  const params: string[] = [];
  if (filters?.action) {
    clauses.push("action = ?");
    params.push(filters.action);
  }
  if (filters?.outcome) {
    clauses.push("outcome = ?");
    params.push(filters.outcome);
  }
  if (filters?.actorOid) {
    clauses.push("actor_oid = ?");
    params.push(filters.actorOid);
  }
  if (filters?.sinceIso) {
    clauses.push("created_at >= ?");
    params.push(filters.sinceIso);
  }
  return { clause: clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "", params };
}

/** Best-effort fsync (see backupTo): never fail an operation over durability on platforms that refuse it. */
function fsyncBestEffort(path: string): void {
  try {
    const fd = openSync(path, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    /* best effort */
  }
}

function hashProposalNonce(nonce: string): string {
  return createHash("sha256").update(nonce, "utf8").digest("hex");
}

function timingSafeNonceEqual(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, "hex");
  const b = Buffer.from(bHex, "hex");
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

export class Hermes365Store {
  private readonly db: DatabaseSync;
  private closed = false;

  constructor(readonly dbPath: string) {
    if (dbPath !== ":memory:") {
      const dir = dirname(dbPath);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      // Tighten a pre-existing world-readable dir/db (contains nonces + audit).
      try {
        chmodSync(dir, 0o700);
      } catch {
        /* best effort */
      }
      try {
        if (existsSync(dbPath)) chmodSync(dbPath, 0o600);
      } catch {
        /* best effort */
      }
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA synchronous = FULL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.runMigrations();
    if (dbPath !== ":memory:") {
      // WAL/SHM sidecars are created by SQLite after open and can hold
      // nonce/audit pages; tighten them + any pre-existing backups.
      for (const suffix of ["", "-wal", "-shm"]) {
        try {
          if (existsSync(dbPath + suffix)) chmodSync(dbPath + suffix, 0o600);
        } catch {
          /* best effort */
        }
      }
      try {
        const backupsDir = join(dirname(dbPath), "backups");
        if (existsSync(backupsDir)) {
          chmodSync(backupsDir, 0o700);
          for (const f of readdirSync(backupsDir)) {
            try {
              chmodSync(join(backupsDir, f), 0o600);
            } catch {
              /* best effort */
            }
          }
        }
      } catch {
        /* best effort */
      }
    }
  }

  /**
   * Runs fn inside a single SQLite transaction (BEGIN/COMMIT, ROLLBACK on
   * throw). For multi-row writes that must land atomically (project import).
   * Synchronous store: fn must be synchronous.
   */
  withTransaction<T>(fn: () => T): T {
    this.db.exec("BEGIN");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // already rolled back / no active transaction
      }
      throw err;
    }
  }

  /**
   * Integrity-probes an external SQLite file (e.g. a backup being considered
   * for restore) without touching this store's connection. All node:sqlite
   * access funnels through this class so an experimental-API breakage on a
   * Node bump surfaces here first, not scattered across routes.
   */
  probeDatabaseFile(path: string): { healthy: boolean; issues: string[]; unreadable?: string } {
    let probe: DatabaseSync | undefined;
    try {
      probe = new DatabaseSync(path, { readOnly: true });
      const rows = probe.prepare("PRAGMA integrity_check").all() as Array<Record<string, unknown>>;
      const issues = rows.map((r) => String(Object.values(r)[0] ?? "")).filter((v) => v && v !== "ok");
      if (rows.length !== 1) issues.push(`unexpected integrity_check result (${rows.length} rows)`);
      return { healthy: issues.length === 0, issues };
    } catch (err) {
      return {
        healthy: false,
        issues: [],
        unreadable: err instanceof Error ? err.message : String(err),
      };
    } finally {
      probe?.close();
    }
  }

  /** Returns integrity_check offenses (empty when healthy). */
  integrityCheck(): string[] {
    try {
      const rows = this.db.prepare("PRAGMA integrity_check").all() as Array<Record<string, unknown>>;
      return rows.map((r) => String(Object.values(r)[0] ?? "")).filter((v) => v && v !== "ok");
    } catch (err) {
      return [err instanceof Error ? err.message : String(err)];
    }
  }

  private runMigrations(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = this.db.prepare("SELECT version FROM schema_migrations").all() as Array<{ version: number }>;
    const applied = new Set(appliedRows.map((r) => r.version));

    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      this.db.exec("BEGIN");
      try {
        // Tolerate partially-applied DDL (columns exist but the version row
        // was never recorded) by dropping already-existing ADD COLUMN clauses.
        const existingColumns = new Set<string>();
        for (const match of migration.sql.matchAll(/ALTER TABLE\s+(\w+)\s+ADD COLUMN\s+(\w+)/gi)) {
          const [, table, column] = match;
          if (table && column) {
            const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<Record<string, unknown>>;
            for (const c of cols) existingColumns.add(`${table.toLowerCase()}.${String(c.name).toLowerCase()}`);
          }
        }
        const sql = migration.sql.replace(
          /ALTER TABLE\s+(\w+)\s+ADD COLUMN\s+(\w+)[^;]*;/gi,
          (statement, table: string, column: string) =>
            existingColumns.has(`${table.toLowerCase()}.${column.toLowerCase()}`) ? "" : statement,
        );
        this.db.exec(sql);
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

  /**
   * Releases a dedupe claim when pre-ack processing threw, so the Bot
   * Framework retry reprocesses the activity instead of being answered
   * duplicate_ignored (200) and silently losing the message.
   */
  releaseActivityClaim(activityId: string): void {
    this.db.prepare("DELETE FROM processed_activities WHERE activity_id = ?").run(activityId);
  }

  /** Deletes replay-dedupe rows received before the given ISO timestamp. */
  pruneProcessedActivities(olderThanIso: string): number {
    const result = this.db.prepare("DELETE FROM processed_activities WHERE received_at < ?").run(olderThanIso);
    return Number(result.changes);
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
          updated_at = excluded.updated_at`,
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
        updatedAt,
      );
    return { ...mapping, updatedAt };
  }

  getConversationMapping(conversationId: string): ConversationMapping | null {
    const row = this.db.prepare("SELECT * FROM conversation_mappings WHERE conversation_id = ?").get(conversationId) as
      | Record<string, unknown>
      | undefined;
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

    // Collision-safe: Hermes can re-emit the same approval id after a stream
    // reconnect. A plain INSERT would throw and orphan the paused run with
    // no decidable approval; instead return the existing row unchanged.
    const inserted = this.db
      .prepare(
        `INSERT INTO approval_requests (
          id, run_id, profile_slug, project_id, action_type, summary, resource_target,
          risk_level, payload_hash, nonce, status, requested_by, expires_at, created_at,
          gateway_request_id, gateway_choices_json, execution_generation, command, description
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING`,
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
        createdAt,
        input.gatewayRequestId ?? null,
        JSON.stringify(input.gatewayChoices ?? []),
        input.executionGeneration ?? null,
        input.command ?? null,
        input.description ?? null,
      );
    if (inserted.changes === 0) {
      const existing = this.getApprovalRequest(id);
      if (existing) return existing;
    }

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
      forwardingStatus: "forwarded" as const,
      forwardedAt: null,
      forwardAttempts: 0,
      nextForwardAt: null,
      gatewayRequestId: input.gatewayRequestId ?? null,
      gatewayChoices: input.gatewayChoices ?? [],
      executionGeneration: input.executionGeneration ?? null,
      command: input.command ?? null,
      description: input.description ?? null,
      decisionChoice: null,
    };
  }

  getApprovalRequest(id: string): ApprovalRequest | null {
    const row = this.db.prepare("SELECT * FROM approval_requests WHERE id = ?").get(id) as
      | Record<string, unknown>
      | undefined;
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
            "SELECT * FROM approval_requests WHERE status = 'pending' AND project_id = ? ORDER BY created_at DESC",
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
    // The store is the atomic authority: enforce the choice whitelist and
    // decision↔choice agreement here too (route schemas refine, but direct
    // store callers must not persist an incoherent decision).
    if (input.choice !== undefined) {
      if (!["once", "session", "always", "deny"].includes(input.choice)) return null;
      if ((input.decision === "denied") !== (input.choice === "deny")) return null;
    }
    const now = new Date().toISOString();
    // Scope validation against the choices the gateway offered at request
    // time (immutable after creation, so a pre-read is race-safe here). An
    // absent/legacy choice list defers validation to the gateway itself.
    if (input.choice) {
      const row = this.db.prepare("SELECT gateway_choices_json FROM approval_requests WHERE id = ?").get(input.id) as
        | { gateway_choices_json?: unknown }
        | undefined;
      if (!row) return null;
      let offered: string[] = [];
      try {
        const parsed: unknown = JSON.parse(String(row.gateway_choices_json ?? "[]"));
        if (Array.isArray(parsed)) offered = parsed.filter((c): c is string => typeof c === "string");
      } catch {
        offered = [];
      }
      if (offered.length > 0 && !offered.includes(input.choice)) return null;
    }
    const sql = input.expectedPayloadHash
      ? `UPDATE approval_requests
         SET status = ?, decided_by_oid = ?, decision_reason = ?, decided_at = ?, decision_choice = ?,
             forwarding_status = 'pending', forwarded_at = NULL, forward_attempts = 0
         WHERE id = ? AND nonce = ? AND payload_hash = ? AND status = 'pending' AND expires_at > ?`
      : `UPDATE approval_requests
         SET status = ?, decided_by_oid = ?, decision_reason = ?, decided_at = ?, decision_choice = ?,
             forwarding_status = 'pending', forwarded_at = NULL, forward_attempts = 0
         WHERE id = ? AND nonce = ? AND status = 'pending' AND expires_at > ?`;

    const params = input.expectedPayloadHash
      ? [
          input.decision,
          input.decidedByOid,
          input.reason ?? null,
          now,
          input.choice ?? null,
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
          input.choice ?? null,
          input.id,
          input.nonce,
          now,
        ];

    const res = this.db.prepare(sql).run(...params);
    if (Number(res.changes) !== 1) return null;
    return this.getApprovalRequest(input.id);
  }

  /**
   * Immediately dead-letters a pending forward (e.g. gateway 409
   * approval_not_pending on retry: the prompt is gone upstream either
   * way, so further retries cannot succeed).
   */
  deadLetterApproval(id: string): ApprovalRequest | null {
    this.db
      .prepare(
        "UPDATE approval_requests SET forwarding_status = 'dead', next_forward_at = NULL WHERE id = ? AND forwarding_status = 'pending'",
      )
      .run(id);
    return this.getApprovalRequest(id);
  }

  /** Marks a decided approval as successfully forwarded to Hermes. */
  markApprovalForwarded(id: string): void {
    this.db
      .prepare(
        `UPDATE approval_requests
         SET forwarding_status = 'forwarded', forwarded_at = ?, forward_attempts = forward_attempts + 1
         WHERE id = ? AND forwarding_status = 'pending'`,
      )
      .run(new Date().toISOString(), id);
  }

  /**
   * Records a failed forwarding attempt with exponential backoff.
   * After maxAttempts the row is dead-lettered (forwarding_status='dead')
   * so one poison approval cannot starve the outbox forever.
   * Returns the updated row (or null when not pending).
   */
  recordApprovalForwardAttempt(id: string, maxAttempts = 10): ApprovalRequest | null {
    this.db
      .prepare(
        "UPDATE approval_requests SET forward_attempts = forward_attempts + 1 WHERE id = ? AND forwarding_status = 'pending'",
      )
      .run(id);
    const row = this.getApprovalRequest(id);
    if (row?.forwardingStatus !== "pending") return row;
    if (row.forwardAttempts >= maxAttempts) {
      this.db
        .prepare("UPDATE approval_requests SET forwarding_status = 'dead', next_forward_at = NULL WHERE id = ?")
        .run(id);
      return this.getApprovalRequest(id);
    }
    const delayMs = Math.min(30_000 * 2 ** Math.max(0, row.forwardAttempts - 1), 60 * 60 * 1000);
    this.db
      .prepare("UPDATE approval_requests SET next_forward_at = ? WHERE id = ?")
      .run(new Date(Date.now() + delayMs).toISOString(), id);
    return this.getApprovalRequest(id);
  }

  /**
   * Requeues a dead-lettered approval for forwarding (audit REL-3): resets
   * the attempt budget and makes the row immediately due. Only valid from
   * forwarding_status='dead'; returns null otherwise.
   */
  requeueDeadLetteredApproval(id: string): ApprovalRequest | null {
    const res = this.db
      .prepare(
        `UPDATE approval_requests
         SET forwarding_status = 'pending', forward_attempts = 0, next_forward_at = NULL, forwarded_at = NULL
         WHERE id = ? AND forwarding_status = 'dead'`,
      )
      .run(id);
    if (Number(res.changes) !== 1) return null;
    return this.getApprovalRequest(id);
  }

  /** Count of decided approvals whose forwarding dead-lettered (attempts exhausted). */
  countDeadLetteredApprovals(): number {
    const row = this.db.prepare("SELECT COUNT(*) AS c FROM approval_requests WHERE forwarding_status = 'dead'").get() as
      | { c: number }
      | undefined;
    return Number(row?.c ?? 0);
  }

  /** Lists due decided approvals whose Hermes forwarding is still pending (outbox). */
  listUnforwardedDecisions(limit = 50, dueBeforeIso: string = new Date().toISOString()): ApprovalRequest[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM approval_requests
         WHERE status IN ('approved', 'denied') AND forwarding_status = 'pending'
           AND (next_forward_at IS NULL OR next_forward_at <= ?)
         ORDER BY decided_at ASC LIMIT ?`,
      )
      .all(dueBeforeIso, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapApprovalRow(r));
  }

  getPrincipal(entraOid: string): {
    entraOid: string;
    tenantId: string;
    displayName: string;
    email: string;
    role: "owner" | "collaborator" | "viewer";
    createdAt: string;
  } | null {
    const row = this.db.prepare("SELECT * FROM principals WHERE lower(entra_oid) = lower(?)").get(entraOid) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      entraOid: String(row.entra_oid),
      tenantId: String(row.tenant_id),
      displayName: String(row.display_name ?? ""),
      email: String(row.email ?? ""),
      role: row.role as "owner" | "collaborator" | "viewer",
      createdAt: String(row.created_at),
    };
  }

  /**
   * Atomically claims a Planner mapping slot; true if this caller won the claim.
   * A stale empty claim (crashed pusher) older than ttlSeconds is reclaimed
   * so one crash cannot wedge a task's pushes forever.
   */
  claimPlannerMapping(kanbanTaskId: string, planId: string, bucketId: string, ttlSeconds = 120): boolean {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - ttlSeconds * 1000).toISOString();
    const result = this.db
      .prepare(
        `INSERT INTO planner_task_mappings (kanban_task_id, planner_task_id, plan_id, bucket_id, pushed_at)
         VALUES (?, '', ?, ?, ?)
         ON CONFLICT(kanban_task_id) DO UPDATE SET
           plan_id = excluded.plan_id,
           bucket_id = excluded.bucket_id,
           pushed_at = excluded.pushed_at
         WHERE planner_task_id = '' AND pushed_at < ?`,
      )
      .run(kanbanTaskId, planId, bucketId, now.toISOString(), staleBefore);
    return Number(result.changes) === 1;
  }

  upsertProject(project: ProjectContext): ProjectContext {
    this.db
      .prepare(
        `INSERT INTO projects (
          id, slug, name, description, status, priority,
          hermes_project_slug, hermes_kanban_board, teams_channel_id, teams_team_id,
          local_workspace_path, git_repo_path, sharepoint_site_id, planner_plan_id,
          approval_policy, chief_agent_slug, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
          planner_plan_id = excluded.planner_plan_id,
          approval_policy = excluded.approval_policy,
          chief_agent_slug = excluded.chief_agent_slug,
          updated_at = excluded.updated_at`,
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
        project.plannerPlanId,
        project.approvalPolicy,
        project.chiefAgentSlug,
        project.createdAt,
        project.updatedAt,
      );
    return project;
  }

  getProjectByTeamsChannel(channelId: string): ProjectContext | null {
    const row = this.db.prepare("SELECT * FROM projects WHERE teams_channel_id = ?").get(channelId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapProjectRow(row) : null;
  }

  listProjects(): ProjectContext[] {
    const rows = this.db.prepare("SELECT * FROM projects ORDER BY updated_at DESC").all() as Array<
      Record<string, unknown>
    >;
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
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        createdAt,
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

  listAuditEvents(
    limit = 100,
    offset = 0,
    filters?: { action?: string; outcome?: string; actorOid?: string; sinceIso?: string },
  ): AuditEventRecord[] {
    const safeLimit = Math.min(Math.max(Math.floor(limit) || 100, 1), 1000);
    const safeOffset = Math.max(Math.floor(offset) || 0, 0);
    const { clause, params } = buildAuditWhereClause(filters);
    const rows = this.db
      .prepare(`SELECT * FROM audit_events${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...params, safeLimit, safeOffset) as Array<Record<string, unknown>>;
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
      metadata: safeJsonParseObject(row.metadata_json),
      createdAt: String(row.created_at),
    }));
  }

  /** Total audit events matching the same filters as listAuditEvents (for honest pagination disclosure). */
  countAuditEvents(filters?: { action?: string; outcome?: string; actorOid?: string; sinceIso?: string }): number {
    const { clause, params } = buildAuditWhereClause(filters);
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM audit_events${clause}`).get(...params) as
      | Record<string, unknown>
      | undefined;
    return Number(row?.n ?? 0);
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
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.projectId, input.title, input.rationale, input.sourceUrl ?? null, input.recordedByOid, createdAt);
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

  /** Deletes one decision scoped to its project; false when not found there. */
  deleteDecision(projectId: string, decisionId: string): boolean {
    const result = this.db
      .prepare("DELETE FROM project_decisions WHERE id = ? AND project_id = ?")
      .run(decisionId, projectId);
    return Number(result.changes) === 1;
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
         WHERE id = ?`,
      )
      .run(params.activityId, params.conversationId, params.serviceUrl, params.approvalId);
  }

  getApprovalTeamsRef(approvalId: string): {
    activityId: string;
    conversationId: string;
    serviceUrl: string;
  } | null {
    const row = this.db
      .prepare("SELECT teams_activity_id, teams_conversation_id, teams_service_url FROM approval_requests WHERE id = ?")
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
    const row = this.db.prepare("SELECT * FROM planner_task_mappings WHERE kanban_task_id = ?").get(kanbanTaskId) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      kanbanTaskId: String(row.kanban_task_id),
      plannerTaskId: String(row.planner_task_id),
      planId: String(row.plan_id),
      bucketId: String(row.bucket_id),
      pushedAt: String(row.pushed_at),
    };
  }

  savePlannerMapping(mapping: { kanbanTaskId: string; plannerTaskId: string; planId: string; bucketId: string }): void {
    this.db
      .prepare(
        `INSERT INTO planner_task_mappings (kanban_task_id, planner_task_id, plan_id, bucket_id, pushed_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(kanban_task_id) DO UPDATE SET
           planner_task_id = excluded.planner_task_id,
           plan_id = excluded.plan_id,
           bucket_id = excluded.bucket_id,
           pushed_at = excluded.pushed_at`,
      )
      .run(mapping.kanbanTaskId, mapping.plannerTaskId, mapping.planId, mapping.bucketId, new Date().toISOString());
  }

  /** Releases an empty Planner claim (create failed before a task id existed). */
  releasePlannerClaim(kanbanTaskId: string): void {
    this.db
      .prepare("DELETE FROM planner_task_mappings WHERE kanban_task_id = ? AND planner_task_id = ''")
      .run(kanbanTaskId);
  }

  trackActiveRun(run: { runId: string; profileSlug: string; projectId?: string | null; status?: string }): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO active_runs (run_id, profile_slug, project_id, status, started_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(run_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
      )
      .run(run.runId, run.profileSlug, run.projectId ?? null, run.status ?? "running", now, now);
  }

  removeActiveRun(runId: string): void {
    this.db.prepare("DELETE FROM active_runs WHERE run_id = ?").run(runId);
  }

  /**
   * Atomically reserves a concurrency slot before createRun (synchronous
   * check+insert in one tick). Returns a placeholder run id to confirm with
   * confirmRunSlot after Hermes returns the real run id, or null when full.
   */
  tryReserveRunSlot(run: { profileSlug: string; projectId?: string | null }, cap: number): string | null {
    const count = Number((this.db.prepare("SELECT COUNT(*) AS c FROM active_runs").get() as { c: number }).c);
    if (count >= cap) return null;
    const placeholderId = `pending-${randomUUID()}`;
    this.trackActiveRun({
      runId: placeholderId,
      profileSlug: run.profileSlug,
      projectId: run.projectId ?? null,
      status: "pending",
    });
    return placeholderId;
  }

  confirmRunSlot(placeholderId: string, runId: string): void {
    if (placeholderId === runId) return;
    this.db
      .prepare("UPDATE active_runs SET run_id = ?, status = 'running', updated_at = ? WHERE run_id = ?")
      .run(runId, new Date().toISOString(), placeholderId);
  }

  releaseRunSlot(placeholderId: string): void {
    this.db.prepare("DELETE FROM active_runs WHERE run_id = ?").run(placeholderId);
  }

  listActiveRuns(): Array<{
    runId: string;
    profileSlug: string;
    projectId: string | null;
    status: string;
    startedAt: string | null;
  }> {
    const rows = this.db
      .prepare("SELECT run_id, profile_slug, project_id, status, started_at FROM active_runs ORDER BY started_at DESC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      runId: String(r.run_id),
      profileSlug: String(r.profile_slug),
      projectId: r.project_id ? String(r.project_id) : null,
      status: String(r.status),
      startedAt: r.started_at ? String(r.started_at) : null,
    }));
  }

  /**
   * Records one run's token usage in the durable per-run ledger (migration
   * v13). INSERT OR IGNORE on run_id makes the table itself the cross-restart
   * dedupe authority. Returns true when a new row was inserted.
   */
  recordTokenUsageRun(input: {
    runId: string;
    profileSlug: string;
    projectId?: string | null;
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    reasoningTokens?: number;
    model?: string | null;
  }): boolean {
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO token_usage_runs
           (run_id, profile_slug, project_id, input_tokens, output_tokens, total_tokens,
            cache_read_tokens, cache_write_tokens, reasoning_tokens, recorded_at, model)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.runId,
        input.profileSlug,
        input.projectId ?? null,
        Math.trunc(input.inputTokens ?? 0),
        Math.trunc(input.outputTokens ?? 0),
        Math.trunc(input.totalTokens ?? (input.inputTokens ?? 0) + (input.outputTokens ?? 0)),
        Math.trunc(input.cacheReadTokens ?? 0),
        Math.trunc(input.cacheWriteTokens ?? 0),
        Math.trunc(input.reasoningTokens ?? 0),
        new Date().toISOString(),
        input.model?.trim() ? input.model.trim().slice(0, 128) : null,
      );
    return Number(result.changes) === 1;
  }

  /** Per-project token aggregates from the ledger (unattributed runs keyed null). */
  tokenUsageByProject(): Array<{
    projectId: string | null;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    reasoningTokens: number;
    runs: number;
  }> {
    const rows = this.db
      .prepare(
        `SELECT project_id,
                SUM(input_tokens) AS input_tokens,
                SUM(output_tokens) AS output_tokens,
                SUM(total_tokens) AS total_tokens,
                SUM(cache_read_tokens) AS cache_read_tokens,
                SUM(cache_write_tokens) AS cache_write_tokens,
                SUM(reasoning_tokens) AS reasoning_tokens,
                COUNT(*) AS runs
         FROM token_usage_runs GROUP BY project_id`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      projectId: r.project_id ? String(r.project_id) : null,
      inputTokens: Number(r.input_tokens ?? 0),
      outputTokens: Number(r.output_tokens ?? 0),
      totalTokens: Number(r.total_tokens ?? 0),
      cacheReadTokens: Number(r.cache_read_tokens ?? 0),
      cacheWriteTokens: Number(r.cache_write_tokens ?? 0),
      reasoningTokens: Number(r.reasoning_tokens ?? 0),
      runs: Number(r.runs ?? 0),
    }));
  }

  /** Per-model token aggregates from the ledger (forward-looking: rows recorded before model capture, or payloads without a model, key null). Price application happens at the health surface, not in the store. */
  tokenUsageByModel(): Array<{
    model: string | null;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    reasoningTokens: number;
    runs: number;
  }> {
    const rows = this.db
      .prepare(
        `SELECT model,
                SUM(input_tokens) AS input_tokens,
                SUM(output_tokens) AS output_tokens,
                SUM(total_tokens) AS total_tokens,
                SUM(cache_read_tokens) AS cache_read_tokens,
                SUM(cache_write_tokens) AS cache_write_tokens,
                SUM(reasoning_tokens) AS reasoning_tokens,
                COUNT(*) AS runs
         FROM token_usage_runs GROUP BY model`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      model: r.model ? String(r.model) : null,
      inputTokens: Number(r.input_tokens ?? 0),
      outputTokens: Number(r.output_tokens ?? 0),
      totalTokens: Number(r.total_tokens ?? 0),
      cacheReadTokens: Number(r.cache_read_tokens ?? 0),
      cacheWriteTokens: Number(r.cache_write_tokens ?? 0),
      reasoningTokens: Number(r.reasoning_tokens ?? 0),
      runs: Number(r.runs ?? 0),
    }));
  }

  /** Most recent per-run ledger rows for owner metrics surfacing. */
  recentTokenUsageRuns(limit = 20): TokenUsageRunRow[] {
    const safeLimit = Math.max(1, Math.min(Math.trunc(limit) || 20, 100));
    const rows = this.db
      .prepare(
        `SELECT run_id, profile_slug, project_id, model, input_tokens, output_tokens, total_tokens,
                cache_read_tokens, cache_write_tokens, reasoning_tokens, recorded_at
         FROM token_usage_runs ORDER BY recorded_at DESC, rowid DESC LIMIT ?`,
      )
      .all(safeLimit) as Array<Record<string, unknown>>;
    return rows.map(mapTokenUsageRunRow);
  }

  /**
   * Filtered ledger query for owner tooling: any combination of project /
   * profile / since (ISO-8601, inclusive) filters, newest first. Limit is
   * clamped to [1, 500]. This is the query surface over the same rows the
   * recorder aggregates are derived from; it never feeds those aggregates.
   */
  queryTokenUsageRuns(opts: {
    projectId?: string;
    profileSlug?: string;
    sinceIso?: string;
    limit?: number;
  }): TokenUsageRunRow[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (opts.projectId) {
      clauses.push("project_id = ?");
      params.push(opts.projectId);
    }
    if (opts.profileSlug) {
      clauses.push("profile_slug = ?");
      params.push(opts.profileSlug);
    }
    if (opts.sinceIso) {
      clauses.push("recorded_at >= ?");
      params.push(opts.sinceIso);
    }
    const safeLimit = Math.max(1, Math.min(Math.trunc(opts.limit ?? 100) || 100, 500));
    const where = clauses.length > 0 ? ` WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(
        `SELECT run_id, profile_slug, project_id, model, input_tokens, output_tokens, total_tokens,
                cache_read_tokens, cache_write_tokens, reasoning_tokens, recorded_at
         FROM token_usage_runs${where} ORDER BY recorded_at DESC, rowid DESC LIMIT ?`,
      )
      .all(...params, safeLimit) as Array<Record<string, unknown>>;
    return rows.map(mapTokenUsageRunRow);
  }

  /**
   * Persists (or replaces) the suspended-delivery intent on a tracked run.
   * Accumulated text is capped so a long pre-approval transcript cannot
   * grow the row without bound. Returns false when no tracked row exists.
   */
  recordSuspendedDeliveryIntent(intent: {
    runId: string;
    conversationId: string;
    serviceUrl: string;
    accumulatedText?: string | null;
  }): boolean {
    const now = new Date().toISOString();
    const result = this.db
      .prepare(
        `UPDATE active_runs
         SET delivery_conversation_id = ?, delivery_service_url = ?,
             delivery_accumulated_text = ?, delivery_attempts = 0,
             delivery_recorded_at = ?, updated_at = ?
         WHERE run_id = ?`,
      )
      .run(
        intent.conversationId,
        intent.serviceUrl,
        (intent.accumulatedText ?? "").slice(0, 20_000),
        now,
        now,
        intent.runId,
      );
    return Number(result.changes) === 1;
  }

  getSuspendedDeliveryIntent(runId: string): SuspendedDeliveryIntent | null {
    const row = this.db
      .prepare(
        `SELECT run_id, profile_slug, project_id,
                delivery_conversation_id, delivery_service_url, delivery_accumulated_text,
                delivery_attempts, delivery_recorded_at, updated_at
         FROM active_runs
         WHERE run_id = ? AND delivery_conversation_id IS NOT NULL AND delivery_service_url IS NOT NULL`,
      )
      .get(runId) as Record<string, unknown> | undefined;
    return row ? this.mapDeliveryIntentRow(row) : null;
  }

  /** Lists runs with a pending suspended-delivery intent, oldest first. */
  listSuspendedDeliveryIntents(): SuspendedDeliveryIntent[] {
    const rows = this.db
      .prepare(
        `SELECT run_id, profile_slug, project_id,
                delivery_conversation_id, delivery_service_url, delivery_accumulated_text,
                delivery_attempts, delivery_recorded_at, updated_at
         FROM active_runs
         WHERE delivery_conversation_id IS NOT NULL AND delivery_service_url IS NOT NULL
         ORDER BY updated_at ASC`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapDeliveryIntentRow(r));
  }

  /** Clears the delivery intent columns; the tracking row itself is kept. */
  clearSuspendedDeliveryIntent(runId: string): void {
    this.db
      .prepare(
        `UPDATE active_runs
         SET delivery_conversation_id = NULL, delivery_service_url = NULL,
             delivery_accumulated_text = NULL, delivery_attempts = 0,
             delivery_recorded_at = NULL, updated_at = ?
         WHERE run_id = ?`,
      )
      .run(new Date().toISOString(), runId);
  }

  /** Increments the failed-delivery counter; returns the new count or null if untracked. */
  bumpSuspendedDeliveryAttempts(runId: string): number | null {
    const result = this.db
      .prepare("UPDATE active_runs SET delivery_attempts = delivery_attempts + 1 WHERE run_id = ?")
      .run(runId);
    if (Number(result.changes) !== 1) return null;
    const row = this.db.prepare("SELECT delivery_attempts FROM active_runs WHERE run_id = ?").get(runId) as
      | Record<string, unknown>
      | undefined;
    return row ? Number(row.delivery_attempts ?? 0) : null;
  }

  private mapDeliveryIntentRow(row: Record<string, unknown>): SuspendedDeliveryIntent {
    return {
      runId: String(row.run_id),
      profileSlug: String(row.profile_slug),
      projectId: row.project_id ? String(row.project_id) : null,
      conversationId: String(row.delivery_conversation_id),
      serviceUrl: String(row.delivery_service_url),
      accumulatedText: String(row.delivery_accumulated_text ?? ""),
      deliveryAttempts: Number(row.delivery_attempts ?? 0),
      recordedAt: row.delivery_recorded_at ? String(row.delivery_recorded_at) : null,
      updatedAt: String(row.updated_at ?? ""),
    };
  }

  /**
   * Records (or re-issues) a project proposal with a hashed card nonce.
   * Re-issuing the same id replaces slug/nonce/expiry and resets consumption
   * (previously sent cards for that id become invalid). Default TTL 24h.
   */
  createProjectProposal(input: {
    id: string;
    slug: string;
    nonce: string;
    ttlSeconds?: number;
    name?: string;
    objectives?: string;
    recommendedAgents?: string[];
    conversationId?: string;
    serviceUrl?: string;
  }): ProjectProposalRecord {
    const now = new Date();
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + (input.ttlSeconds ?? 86_400) * 1000).toISOString();
    const nonceHash = hashProposalNonce(input.nonce);
    this.db
      .prepare(
        `INSERT INTO project_proposals (id, slug, nonce_hash, created_at, expires_at, consumed_at, name, objectives, recommended_agents, conversation_id, service_url, activity_id)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(id) DO UPDATE SET
           slug = excluded.slug,
           nonce_hash = excluded.nonce_hash,
           created_at = excluded.created_at,
           expires_at = excluded.expires_at,
           consumed_at = NULL,
           name = excluded.name,
           objectives = excluded.objectives,
           recommended_agents = excluded.recommended_agents,
           conversation_id = excluded.conversation_id,
           service_url = excluded.service_url,
           activity_id = NULL`,
      )
      .run(
        input.id,
        input.slug,
        nonceHash,
        createdAt,
        expiresAt,
        input.name ?? null,
        input.objectives ?? null,
        JSON.stringify(input.recommendedAgents ?? []),
        input.conversationId ?? null,
        input.serviceUrl ?? null,
      );
    return {
      id: input.id,
      slug: input.slug,
      nonceHash,
      createdAt,
      expiresAt,
      consumedAt: null,
      name: input.name ?? null,
      objectives: input.objectives ?? null,
      recommendedAgents: input.recommendedAgents ?? [],
      conversationId: input.conversationId ?? null,
      serviceUrl: input.serviceUrl ?? null,
      activityId: null,
    };
  }

  getProjectProposal(id: string): ProjectProposalRecord | null {
    const row = this.db
      .prepare(
        "SELECT id, slug, nonce_hash, created_at, expires_at, consumed_at, name, objectives, recommended_agents, conversation_id, service_url, activity_id FROM project_proposals WHERE id = ?",
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapProjectProposalRow(row) : null;
  }

  /**
   * Single-use nonce verification: hashes the presented nonce (SHA-256),
   * timing-safe-compares it against the stored hash, enforces expiry, then
   * atomically stamps consumed_at. A mismatch/expiry does NOT burn the
   * proposal (a correct retry within the window still works); a successful
   * consume makes every later attempt "already_used".
   */
  consumeProjectProposal(id: string, nonce: string): ConsumeProjectProposalResult {
    const row = this.getProjectProposal(id);
    if (!row) return { ok: false, reason: "not_found" };
    if (row.consumedAt) return { ok: false, reason: "already_used" };
    const now = new Date().toISOString();
    if (row.expiresAt <= now) return { ok: false, reason: "expired" };
    if (!timingSafeNonceEqual(hashProposalNonce(nonce), row.nonceHash)) return { ok: false, reason: "mismatch" };
    const result = this.db
      .prepare(
        `UPDATE project_proposals SET consumed_at = ?
         WHERE id = ? AND nonce_hash = ? AND consumed_at IS NULL AND expires_at > ?`,
      )
      .run(now, id, row.nonceHash, now);
    if (Number(result.changes) !== 1) return { ok: false, reason: "already_used" };
    return { ok: true, proposal: { ...row, consumedAt: now } };
  }

  /** Deletes a proposal row (issuance cleanup when the card send fails). */
  deleteProjectProposal(id: string): boolean {
    const result = this.db.prepare("DELETE FROM project_proposals WHERE id = ?").run(id);
    return Number(result.changes) === 1;
  }

  /** Attaches the sent card's activity ref for later in-place updates. */
  attachProjectProposalActivity(id: string, activityId: string): boolean {
    const result = this.db.prepare("UPDATE project_proposals SET activity_id = ? WHERE id = ?").run(activityId, id);
    return Number(result.changes) === 1;
  }

  private mapProjectProposalRow(row: Record<string, unknown>): ProjectProposalRecord {
    return {
      id: String(row.id),
      slug: String(row.slug),
      nonceHash: String(row.nonce_hash),
      createdAt: String(row.created_at),
      expiresAt: String(row.expires_at),
      consumedAt: row.consumed_at ? String(row.consumed_at) : null,
      name: row.name ? String(row.name) : null,
      objectives: row.objectives ? String(row.objectives) : null,
      recommendedAgents: (() => {
        try {
          const parsed = JSON.parse(String(row.recommended_agents ?? "[]")) as unknown;
          return Array.isArray(parsed) ? parsed.filter((a): a is string => typeof a === "string") : [];
        } catch {
          return [];
        }
      })(),
      conversationId: row.conversation_id ? String(row.conversation_id) : null,
      serviceUrl: row.service_url ? String(row.service_url) : null,
      activityId: row.activity_id ? String(row.activity_id) : null,
    };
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
    const rows = this.db.prepare("SELECT * FROM principals ORDER BY created_at ASC").all() as Array<
      Record<string, unknown>
    >;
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
           role = excluded.role`,
      )
      .run(p.entraOid.toLowerCase(), p.tenantId, p.displayName, p.email, p.role, new Date().toISOString());
  }

  deletePrincipal(entraOid: string): boolean {
    const res = this.db.prepare("DELETE FROM principals WHERE lower(entra_oid) = lower(?)").run(entraOid);
    return Number(res.changes) === 1;
  }

  getSetting(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM app_settings WHERE key = ?").get(key) as
      | { value?: unknown }
      | undefined;
    return row?.value !== undefined ? String(row.value) : null;
  }

  setSetting(key: string, value: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, value, now);
  }

  saveProjectDiscussion(input: {
    id?: string;
    projectId: string;
    topic: string;
    participants: string[];
    turns: Array<{ profileSlug: string; output: string }>;
    synthesis?: string;
    createdByOid: string;
  }): {
    id: string;
    projectId: string;
    topic: string;
    participants: string[];
    turns: Array<{ profileSlug: string; output: string }>;
    synthesis: string;
    createdByOid: string;
    createdAt: string;
  } {
    const id = input.id ?? randomUUID();
    const createdAt = new Date().toISOString();
    const synthesis = input.synthesis ?? "";
    this.db
      .prepare(
        `INSERT INTO project_discussions (id, project_id, topic, participants_json, turns_json, synthesis, created_by_oid, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           turns_json = excluded.turns_json,
           synthesis = excluded.synthesis`,
      )
      .run(
        id,
        input.projectId,
        input.topic,
        JSON.stringify(input.participants),
        JSON.stringify(input.turns),
        synthesis,
        input.createdByOid,
        createdAt,
      );
    return {
      id,
      projectId: input.projectId,
      topic: input.topic,
      participants: input.participants,
      turns: input.turns,
      synthesis,
      createdByOid: input.createdByOid,
      createdAt,
    };
  }

  getConversationMappingByProject(projectId: string): ConversationMapping | null {
    const row = this.db
      .prepare("SELECT * FROM conversation_mappings WHERE project_id = ? ORDER BY updated_at DESC LIMIT 1")
      .get(projectId) as Record<string, unknown> | undefined;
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

  listProjectDiscussions(projectId: string): Array<{
    id: string;
    projectId: string;
    topic: string;
    participants: string[];
    turns: Array<{ profileSlug: string; output: string }>;
    synthesis: string;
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
      participants: safeJsonParseArray<string>(row.participants_json),
      turns: safeJsonParseArray<{ profileSlug: string; output: string }>(row.turns_json),
      synthesis: String(row.synthesis ?? ""),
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
      .prepare(
        "SELECT conversation_id, service_url, conversation_ref_json FROM conversation_mappings ORDER BY updated_at DESC LIMIT 1",
      )
      .get() as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      conversationId: String(row.conversation_id),
      serviceUrl: String(row.service_url),
      conversationRef: safeJsonParseObject(row.conversation_ref_json),
    };
  }

  async backupTo(destinationPath: string): Promise<void> {
    mkdirSync(dirname(destinationPath), { recursive: true, mode: 0o700 });
    // Atomic publish: write to a unique sibling temp file, then rename over
    // the destination. A crash mid-backup can no longer leave a torn file
    // at the final name masquerading as the newest backup.
    const tmpPath = join(dirname(destinationPath), `.${basename(destinationPath)}.tmp-${randomUUID()}`);
    try {
      await backup(this.db, tmpPath);
      try {
        chmodSync(tmpPath, 0o600);
      } catch {
        /* best effort */
      }
      // fsync file + parent dir so the rename itself survives OS crash /
      // power loss, not just process crash (audit REL-5). Best-effort: on
      // Windows, fsync on read-only file/dir handles commonly throws
      // (EPERM); rename atomicity still holds there.
      fsyncBestEffort(tmpPath);
      renameSync(tmpPath, destinationPath);
      fsyncBestEffort(dirname(destinationPath));
    } catch (err) {
      rmSync(tmpPath, { force: true });
      throw err;
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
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
      forwardingStatus:
        row.forwarding_status === "pending" ? "pending" : row.forwarding_status === "dead" ? "dead" : "forwarded",
      forwardedAt: row.forwarded_at ? String(row.forwarded_at) : null,
      forwardAttempts: Number(row.forward_attempts ?? 0),
      nextForwardAt: row.next_forward_at ? String(row.next_forward_at) : null,
      gatewayRequestId: row.gateway_request_id ? String(row.gateway_request_id) : null,
      gatewayChoices: (() => {
        try {
          const parsed: unknown = JSON.parse(String(row.gateway_choices_json ?? "[]"));
          return Array.isArray(parsed) ? parsed.filter((c): c is string => typeof c === "string") : [];
        } catch {
          return [];
        }
      })(),
      executionGeneration:
        row.execution_generation === null || row.execution_generation === undefined
          ? null
          : Number(row.execution_generation),
      decisionChoice:
        row.decision_choice === "once" ||
        row.decision_choice === "session" ||
        row.decision_choice === "always" ||
        row.decision_choice === "deny"
          ? row.decision_choice
          : null,
      command: row.command ? String(row.command) : null,
      description: row.description ? String(row.description) : null,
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
      plannerPlanId: row.planner_plan_id ? String(row.planner_plan_id) : null,
      approvalPolicy: row.approval_policy as ProjectContext["approvalPolicy"],
      chiefAgentSlug: String(row.chief_agent_slug ?? "chief-of-staff"),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  // ── Graph Change Notification Subscriptions & Delta Links ─────────────────

  upsertGraphSubscription(input: {
    subscriptionId: string;
    resource: string;
    changeType: string;
    clientStateHash: string;
    expirationDateTime: string;
    deltaLink?: string | null;
    projectId?: string | null;
  }): GraphSubscriptionRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO graph_subscriptions
           (subscription_id, resource, change_type, client_state_hash, expiration_date_time, delta_link, project_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(subscription_id) DO UPDATE SET
           resource = excluded.resource,
           change_type = excluded.change_type,
           client_state_hash = excluded.client_state_hash,
           expiration_date_time = excluded.expiration_date_time,
           delta_link = COALESCE(excluded.delta_link, graph_subscriptions.delta_link),
           project_id = excluded.project_id,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.subscriptionId,
        input.resource,
        input.changeType,
        input.clientStateHash,
        input.expirationDateTime,
        input.deltaLink ?? null,
        input.projectId ?? null,
        now,
        now,
      );
    const saved = this.getGraphSubscription(input.subscriptionId);
    if (!saved) throw new Error(`Failed to persist graph subscription ${input.subscriptionId}`);
    return saved;
  }

  getGraphSubscription(subscriptionId: string): GraphSubscriptionRecord | null {
    const row = this.db.prepare("SELECT * FROM graph_subscriptions WHERE subscription_id = ?").get(subscriptionId) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      subscriptionId: String(row.subscription_id),
      resource: String(row.resource),
      changeType: String(row.change_type),
      clientStateHash: String(row.client_state_hash),
      expirationDateTime: String(row.expiration_date_time),
      deltaLink: row.delta_link ? String(row.delta_link) : null,
      projectId: row.project_id ? String(row.project_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listGraphSubscriptions(): GraphSubscriptionRecord[] {
    const rows = this.db.prepare("SELECT * FROM graph_subscriptions ORDER BY created_at DESC").all() as Array<
      Record<string, unknown>
    >;
    return rows.map((row) => ({
      subscriptionId: String(row.subscription_id),
      resource: String(row.resource),
      changeType: String(row.change_type),
      clientStateHash: String(row.client_state_hash),
      expirationDateTime: String(row.expiration_date_time),
      deltaLink: row.delta_link ? String(row.delta_link) : null,
      projectId: row.project_id ? String(row.project_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  updateGraphSubscriptionExpiration(subscriptionId: string, expirationDateTime: string): void {
    this.db
      .prepare("UPDATE graph_subscriptions SET expiration_date_time = ?, updated_at = ? WHERE subscription_id = ?")
      .run(expirationDateTime, new Date().toISOString(), subscriptionId);
  }

  updateGraphSubscriptionDeltaLink(subscriptionId: string, deltaLink: string): void {
    this.db
      .prepare("UPDATE graph_subscriptions SET delta_link = ?, updated_at = ? WHERE subscription_id = ?")
      .run(deltaLink, new Date().toISOString(), subscriptionId);
  }

  deleteGraphSubscription(subscriptionId: string): boolean {
    const res = this.db.prepare("DELETE FROM graph_subscriptions WHERE subscription_id = ?").run(subscriptionId);
    return Number(res.changes) > 0;
  }

  // ── Teams Bot Native Feedback Loop ────────────────────────────────────────

  recordBotFeedback(input: {
    activityId: string;
    reaction: string;
    comment: string;
    actorOid: string;
  }): BotFeedbackRecord {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        "INSERT INTO bot_feedback (id, activity_id, reaction, comment, actor_oid, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(id, input.activityId, input.reaction, input.comment, input.actorOid, createdAt);
    return { id, ...input, createdAt };
  }

  listBotFeedback(limit = 50): BotFeedbackRecord[] {
    const safeLimit = Math.max(1, Math.min(limit, 200));
    const rows = this.db.prepare("SELECT * FROM bot_feedback ORDER BY created_at DESC LIMIT ?").all(safeLimit) as Array<
      Record<string, unknown>
    >;
    return rows.map((row) => ({
      id: String(row.id),
      activityId: String(row.activity_id),
      reaction: String(row.reaction),
      comment: String(row.comment ?? ""),
      actorOid: String(row.actor_oid),
      createdAt: String(row.created_at),
    }));
  }
}
