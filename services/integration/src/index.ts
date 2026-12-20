import { randomUUID } from "node:crypto";
import { AllowlistPolicy, EntraJwtVerifier } from "@hermes365/auth";
import { HermesGatewayClient } from "@hermes365/hermes-client";
import { Hermes365Store } from "@hermes365/persistence";
import {
  assertBotServiceUrlClaimMatches,
  BotFrameworkJwtVerifier,
  BotFrameworkProactiveSender,
  buildSystemAlertCard,
  type OutgoingTeamsMessage,
  type ProactiveSender,
} from "@hermes365/teams-adapter";
import { HermesCliBridge, KanbanChangeWatcher } from "@hermes365/project-management";
import { createIntegrationApp } from "./app.js";
import { startScheduledBackups } from "./backup-schedule.js";
import { loadConfigFromEnv } from "./config.js";
import { initLogLevel, logEvent } from "./logger.js";
import { renewExpiringGraphSubscriptions } from "./m365-background.js";
import { reconcileSuspendedDeliveries } from "./reconciler.js";
import { applyPendingRestore } from "./restore-apply.js";
import { getUnhandledRejectionCount, incrementUnhandledRejections } from "./rejection-counter.js";
import { resolveLocalDiagToken } from "./diag-token.js";
import { loadPersistedUsageTotals } from "./usage-totals.js";
import { createShutdownHandler } from "./shutdown.js";
import { createSleepGuard } from "./sleep-guard.js";
import { computeSystemAlerts, createSystemAlertEvaluator, readBackupStats } from "./system-alerts.js";
import { ConfiguredTunnelProvider } from "./tunnel.js";

class LocalFallbackProactiveSender implements ProactiveSender {
  async send(message: OutgoingTeamsMessage): Promise<{ activityId: string | null }> {
    logEvent("warn", "teams.proactive.skipped_unconfigured_bot", {
      conversationId: message.conversationId,
      hasCard: Boolean(message.card),
    });
    return { activityId: null };
  }
}

async function main(): Promise<void> {
  const config = loadConfigFromEnv();
  initLogLevel(config.logLevel);
  // Apply a staged restore (see POST /api/v1/system/restore) before opening
  // the store: verify -> snapshot current DB aside -> rename staged in.
  applyPendingRestore(config.dbPath, logEvent);

  const store = new Hermes365Store(config.dbPath);
  const integrityIssues = store.integrityCheck();
  if (integrityIssues.length > 0) {
    logEvent("error", "db.integrity_check_failed", {
      issueCount: integrityIssues.length,
      issues: integrityIssues.slice(0, 3),
    });
  }
  const envOwnerCount = config.allowedUserOids.filter((oid) => !store.getPrincipal(oid)).length;
  if (envOwnerCount > 0) {
    logEvent("warn", "authz.env_owner_fallback", {
      count: envOwnerCount,
      detail:
        "Env-allowlisted OIDs without a principals row resolve to owner. To demote one, remove it from ALLOWED_USER_OIDS and add a principals row with the lesser role.",
    });
  }
  if (config.botAppId && config.entraClientId && config.botAppId.toLowerCase() !== config.entraClientId.toLowerCase()) {
    logEvent("warn", "teams.activity_fire_app_identity_mismatch", {
      detail:
        "BOT_APP_ID differs from ENTRA_CLIENT_ID: server-side activity notifications authenticate as the bot app, so TeamsActivity.Send(.User) consent must be granted on the bot app registration (the manifest activityTypes belong to the Teams app).",
    });
  }
  const allowlist = new AllowlistPolicy({
    allowedTenantId: config.allowedTenantId,
    allowedUserOids: config.allowedUserOids,
    // Store-backed principals (added via the Principals UI/API) may also
    // authenticate; env-allowlisted OIDs remain owners by default.
    dynamicOidCheck: (oid) => store.getPrincipal(oid) !== null,
  });
  let publicHost = "";
  try {
    publicHost = new URL(config.publicBaseUrl).host;
  } catch {
    publicHost = "";
  }
  const jwtVerifier = new EntraJwtVerifier({
    tenantId: config.entraTenantId,
    clientId: config.entraClientId,
    publicHost,
    allowlist,
    roleResolver: (oid) => store.getPrincipal(oid)?.role ?? "owner",
  });
  // Persisted measured token-usage totals (app_settings), fed by every
  // Hermes run stream that reports usage (web, Teams bot, discussions).
  // Corrupt blobs load as zeroed-but-partial (see usage-totals.ts).
  const usageTotals = loadPersistedUsageTotals(store);
  const seenRunIds = new Set(usageTotals.seenRunIds);
  const persistUsageTotals = (): void => {
    usageTotals.seenRunIds = [...seenRunIds].slice(-5000);
    store.setSetting("token_usage_totals_v1", JSON.stringify(usageTotals));
  };
  const recordRunUsage = (
    profileSlug: string,
    usage: {
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
      cacheReadTokens?: number;
      cacheWriteTokens?: number;
      reasoningTokens?: number;
      model?: string;
    },
    runId: string,
  ): void => {
    if (seenRunIds.has(runId)) return;
    seenRunIds.add(runId);
    // Bound in-memory growth to match the persisted window (last 5000): the
    // Set otherwise grows forever in a long-lived process. (Totals dedupe
    // beyond this window is ledger-backed; see token-usage read path.)
    if (seenRunIds.size > 10_000) {
      const keep = [...seenRunIds].slice(-5000);
      seenRunIds.clear();
      for (const id of keep) seenRunIds.add(id);
    }
    const input = usage.inputTokens ?? 0;
    const output = usage.outputTokens ?? 0;
    const total = usage.totalTokens ?? input + output;
    const cacheRead = usage.cacheReadTokens ?? 0;
    const cacheWrite = usage.cacheWriteTokens ?? 0;
    const reasoning = usage.reasoningTokens ?? 0;
    usageTotals.input += input;
    usageTotals.output += output;
    usageTotals.total += total;
    usageTotals.cacheRead += cacheRead;
    usageTotals.cacheWrite += cacheWrite;
    usageTotals.reasoning += reasoning;
    usageTotals.runs += 1;
    const per = usageTotals.byProfile[profileSlug] ?? {
      input: 0,
      output: 0,
      total: 0,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
      runs: 0,
    };
    per.input += input;
    per.output += output;
    per.total += total;
    per.cacheRead = (per.cacheRead ?? 0) + cacheRead;
    per.cacheWrite = (per.cacheWrite ?? 0) + cacheWrite;
    per.reasoning = (per.reasoning ?? 0) + reasoning;
    per.runs += 1;
    usageTotals.byProfile[profileSlug] = per;
    usageTotals.updatedAt = new Date().toISOString();
    persistUsageTotals();
    // Durable per-run ledger (migration v13): the completion hook fires
    // while the active_runs row still carries its project, so attribution
    // is a point lookup. INSERT OR IGNORE is the cross-restart dedupe.
    try {
      const projectId = store.listActiveRuns().find((r) => r.runId === runId)?.projectId ?? null;
      store.recordTokenUsageRun({
        runId,
        profileSlug,
        projectId,
        inputTokens: input,
        outputTokens: output,
        totalTokens: total,
        cacheReadTokens: cacheRead,
        cacheWriteTokens: cacheWrite,
        reasoningTokens: reasoning,
        model: usage.model ?? null,
      });
    } catch (err) {
      // Ledger is additive attribution; aggregate totals above remain
      // authoritative if the ledger write ever fails — but log it so a
      // systematically failing ledger is visible instead of silent.
      logEvent("warn", "token_ledger_write_failed", {
        runId,
        profileSlug,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const hermesClient = new HermesGatewayClient({
    baseUrl: config.hermesGatewayUrl,
    apiServerKey: config.hermesApiServerKey,
    defaultProfileSlug: config.defaultChiefOfStaffSlug,
    onRunUsage: recordRunUsage,
  });
  const tunnelProvider = new ConfiguredTunnelProvider(config.tunnelProvider, config.publicBaseUrl);

  // Expire stale pending approvals and prune replay-dedupe rows at startup.
  store.listPendingApprovals();
  store.pruneProcessedActivities(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());
  const pruneTimer = setInterval(
    () => {
      store.listPendingApprovals();
      store.pruneProcessedActivities(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());
    },
    24 * 60 * 60 * 1000,
  );
  pruneTimer.unref?.();
  // Auto-renew persisted Graph webhook subscriptions every 10 minutes when
  // Microsoft Entra Agent ID is configured for autonomous background access.
  const graphSubRenewTimer = setInterval(
    () => {
      void renewExpiringGraphSubscriptions({ store, config });
    },
    10 * 60 * 1000,
  );
  graphSubRenewTimer.unref?.();
  // Scheduled daily hot backup (retention: newest 14, same as manual POST).
  const stopScheduledBackups = startScheduledBackups(store, config.dbPath, logEvent);

  const botConfigured = Boolean(config.botAppId && config.botAppPassword && config.botTenantId);
  // Fail closed: a tunnel-exposed deployment without Bot credentials would
  // otherwise accept forged activities (tenant/oid come from the JSON body).
  if (config.tunnelProvider !== "none" && !config.botAppId) {
    throw new Error(
      "BOT_APP_ID is required when TUNNEL_PROVIDER is not none: the public bot webhook must verify Bot Framework JWTs. Set BOT_APP_ID/BOT_APP_PASSWORD/BOT_TENANT_ID or set TUNNEL_PROVIDER=none for loopback-only operation.",
    );
  }
  const botJwtVerifier = config.botAppId ? new BotFrameworkJwtVerifier({ botAppId: config.botAppId }) : null;
  const proactiveSender: ProactiveSender = botConfigured
    ? new BotFrameworkProactiveSender({
        botAppId: config.botAppId,
        botAppPassword: config.botAppPassword,
        botTenantId: config.botTenantId,
      })
    : new LocalFallbackProactiveSender();

  const diagToken = resolveLocalDiagToken(config);
  logEvent("info", "diagnostics.token_ready", { source: diagToken.source });

  let kanbanWatcherRef: KanbanChangeWatcher | undefined;
  let shutdownRef: ((signal: string, exitCode?: number) => Promise<void>) | undefined;
  const { app, diagApp, botHandler, broadcastEvent, health } = createIntegrationApp({
    config,
    store,
    hermesClient,
    jwtVerifier,
    allowlist,
    tunnelProvider,
    proactiveSender,
    localDiagToken: diagToken.token,
    enableApprovalForwardRetry: true,
    getKanbanWatcherState: () => kanbanWatcherRef?.snapshot() ?? null,
    getUnhandledRejectionCount,
    requestRestart: () => {
      if (shutdownRef) void shutdownRef("REMOTE_RESTART", 0);
    },
    verifyBotRequest: botJwtVerifier
      ? async (req) => {
          const { serviceUrlClaim } = await botJwtVerifier.verifyAuthorizationHeader(req.headers.authorization);
          // Bind the token to the activity when it carries a serviceUrl
          // claim (audit SEC-8): a valid token minted for another channel
          // must not be replayable with a rewritten body serviceUrl.
          if (!serviceUrlClaim) {
            logEvent("warn", "bot_jwt_serviceurl_claim_absent", {
              detail:
                "Bot Framework JWT carried no serviceUrl claim; accepted under signature/audience/suffix checks only.",
            });
          }
          const bodyServiceUrl =
            req.body &&
            typeof req.body === "object" &&
            typeof (req.body as { serviceUrl?: unknown }).serviceUrl === "string"
              ? ((req.body as { serviceUrl: string }).serviceUrl as string)
              : "";
          assertBotServiceUrlClaimMatches(serviceUrlClaim, bodyServiceUrl);
        }
      : undefined,
  });

  // Sleep/wake + restart recovery: reconcile persisted active runs with Hermes.
  // Runs at startup and every 60s; only terminal or definitively-unknown (404)
  // runs are dropped. Transient upstream errors keep the tracking row.
  let reconcileInFlight = false;
  const reconcileTrackedRuns = async (): Promise<void> => {
    if (reconcileInFlight) return;
    reconcileInFlight = true;
    try {
      // Suspended-delivery pass: runs whose bot poll window expired deliver
      // their terminal outcome here once Hermes reports terminal. Pending/
      // failed intents keep their row and are excluded from generic removal
      // this tick so a failed send retries next tick instead of being dropped.
      const intentRunIds = await reconcileSuspendedDeliveries({
        listSuspendedIntents: () => store.listSuspendedDeliveryIntents(),
        deliverSuspendedOutcome: (runId) => botHandler.deliverSuspendedOutcomeIfTerminal(runId),
        log: logEvent,
      });
      // Never reconcile pending slot reservations (createRun may be in flight).
      const trackedRuns = store.listActiveRuns().filter((r) => r.status !== "pending" && !intentRunIds.has(r.runId));
      if (trackedRuns.length === 0) return;
      try {
        const capabilities = await hermesClient.probeCapabilities();
        const results = await hermesClient.reconcileActiveRuns(trackedRuns);
        for (const result of results) {
          const statusValue = result.status?.status;
          if (result.reachable && result.status && statusValue === "unknown") {
            // Gateway lost this turn's outcome in a restart and paused the
            // session. Acknowledge it (idempotent upstream) so queued turns
            // proceed; keep the tracking row on failure for the next tick.
            const { admissionId, executionGeneration, profileSlug } = result.status;
            if (admissionId !== undefined && executionGeneration !== undefined) {
              try {
                await hermesClient.resolveUnknownRun(profileSlug, result.runId, admissionId, executionGeneration);
                store.removeActiveRun(result.runId);
                logEvent("warn", "runs.reconciled_unknown_resolved", { runId: result.runId });
              } catch (err) {
                logEvent("warn", "runs.reconcile_unknown_failed", {
                  runId: result.runId,
                  error: err instanceof Error ? err.message : String(err),
                });
              }
            } else {
              logEvent("warn", "runs.reconciled_unknown_unresolvable", {
                runId: result.runId,
                reason: "gateway payload carried no admission identity; cannot resolve",
              });
            }
            continue;
          }
          const terminal = statusValue === "completed" || statusValue === "failed" || statusValue === "cancelled";
          if (result.reachable && terminal) {
            store.removeActiveRun(result.runId);
            logEvent("info", "runs.reconciled_terminal", { runId: result.runId, status: statusValue });
          } else if (!result.reachable && result.errorStatus === 404 && capabilities.gatewayReachable) {
            store.removeActiveRun(result.runId);
            logEvent("warn", "runs.reconciled_unknown", { runId: result.runId });
          } else if (result.reachable) {
            logEvent("debug", "runs.reconciled_active", { runId: result.runId, status: statusValue ?? "unknown" });
          }
        }
      } catch (err) {
        logEvent("warn", "runs.reconcile_failed", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      reconcileInFlight = false;
    }
  };
  // Pending slot reservations from a previous process are stale by definition.
  for (const stale of store.listActiveRuns().filter((r) => r.status === "pending")) {
    store.removeActiveRun(stale.runId);
    logEvent("warn", "runs.pending_purged_at_startup", { runId: stale.runId });
  }
  // Reconcile in the background: awaiting it here would delay listen()
  // behind a slow/unreachable Hermes (per-run gateway waits), so readiness
  // would hang on exactly the outage the reconciler exists to observe.
  void reconcileTrackedRuns().catch((err) => {
    logEvent("warn", "runs.reconcile_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  });
  const reconcileTimer = setInterval(() => {
    void reconcileTrackedRuns().catch((err) => {
      logEvent("warn", "runs.reconcile_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    });
  }, 60_000);
  reconcileTimer.unref?.();

  // External Kanban change watcher: stats-diff polling so CLI/agent edits made
  // outside this service still refresh open boards via SSE (count-based, v1).
  const kanbanWatcher = new KanbanChangeWatcher({
    boards: () => {
      const slugs = store
        .listProjects()
        .map((p) => p.hermesKanbanBoard)
        .filter((s): s is string => Boolean(s));
      return [...new Set(["default", ...slugs])];
    },
    fetchStats: async (boardSlug) => {
      const cli = new HermesCliBridge();
      return cli.getKanbanStats(boardSlug);
    },
    watchBoard: (boardSlug, onActivity, onExit) => {
      const cli = new HermesCliBridge();
      return cli.watchKanbanBoard(boardSlug, { onActivity, onExit });
    },
    onError: (boardSlug, consecutiveFailures) => {
      logEvent("warn", "kanban.watcher_fetch_failed", { boardSlug, consecutiveFailures });
    },
    maxWatchBoards: config.kanbanWatchMaxBoards,
    onWatchSkipped: (boardSlug, cap) => {
      logEvent("warn", "kanban.watcher_cap_skip", { boardSlug, cap });
    },
    onChange: (event) => {
      broadcastEvent({ type: "kanban.updated", payload: { boardSlug: event.boardSlug, external: true } });
      logEvent("info", "kanban.external_change_detected", { boardSlug: event.boardSlug });
    },
    intervalMs: 30_000,
  });
  kanbanWatcherRef = kanbanWatcher;
  kanbanWatcher.start();

  // Activity-scoped macOS sleep guard (opt-in via HERMES365_PREVENT_SLEEP=true).
  const sleepGuard = createSleepGuard({
    enabled: process.env.HERMES365_PREVENT_SLEEP === "true",
    onEvent: (event, detail) => {
      logEvent(event === "error" ? "warn" : "info", `sleep_guard.${event}`, detail ? { detail } : {});
    },
  });
  const sleepGuardTimer = setInterval(() => {
    const activeCount = store.listActiveRuns().filter((r) => r.status !== "pending").length;
    sleepGuard.sync(activeCount);
  }, 15_000);
  sleepGuardTimer.unref?.();

  // Push-based alerting: recompute the /system/metrics alert set every 60s
  // (same shared computation) and broadcast + audit transitions only, so
  // dead letters / stale backups / watcher failures surface without polling.
  const alertNotifyCooldownMs = 10 * 60 * 1000;
  const lastAlertSentAt = new Map<string, number>();
  const alertEvaluator = createSystemAlertEvaluator({
    computeAlerts: () => {
      health.refreshDbIntegrityIfStale();
      const backups = readBackupStats(config.dbPath);
      return computeSystemAlerts({
        dbIntegrityOk: health.dbIntegrity.ok,
        scheduledBackupCount: backups.scheduledBackupCount,
        newestScheduledBackupMs: backups.newestScheduledBackupMs,
        deadLetteredApprovals: store.countDeadLetteredApprovals(),
        watcherFailingBoards: kanbanWatcherRef?.snapshot().failingBoards ?? null,
        unhandledRejections: getUnhandledRejectionCount(),
      });
    },
    broadcast: (event) => broadcastEvent(event),
    audit: (action, alert, activeAlerts) => {
      store.appendAuditEvent({
        correlationId: randomUUID(),
        actorOid: "system",
        tenantId: config.allowedTenantId,
        action,
        target: alert,
        outcome: "allowed",
        metadata: { activeAlerts },
      });
    },
    onTransition: (alert, transition, activeAlerts) => {
      logEvent(transition === "raised" ? "warn" : "info", "system.alert_transition", {
        alert,
        transition,
        activeAlerts,
      });
      // Proactively notify the owner in Teams on alert transitions (rate-limited per alert+transition).
      const cooldownKey = `${alert}:${transition}`;
      const now = Date.now();
      const prev = lastAlertSentAt.get(cooldownKey) ?? 0;
      if (now - prev >= alertNotifyCooldownMs) {
        const mapping = store.listLatestConversationMapping();
        if (mapping) {
          lastAlertSentAt.set(cooldownKey, now);
          const card = buildSystemAlertCard({
            alert,
            transition,
            activeAlerts,
            publicBaseUrl: config.publicBaseUrl,
          });
          void proactiveSender
            .send({
              conversationId: mapping.conversationId,
              serviceUrl: mapping.serviceUrl,
              text: `Hermes 365 system alert ${transition}: ${alert}`,
              card,
            })
            .catch((err) => {
              logEvent("warn", "system.alert_teams_notify_failed", {
                alert,
                transition,
                error: err instanceof Error ? err.message : String(err),
              });
            });
        }
      }
    },
    onError: (err) => {
      logEvent("warn", "system.alert_evaluation_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    },
  });
  alertEvaluator.start();

  const server = app.listen(config.port, config.host, () => {
    logEvent("info", "server.started", {
      host: config.host,
      port: config.port,
      tunnelProvider: config.tunnelProvider,
      botFrameworkVerified: Boolean(botJwtVerifier),
      proactiveDeliveryEnabled: botConfigured,
    });
  });

  const diagServer = diagApp.listen(config.localDiagPort, "127.0.0.1", () => {
    logEvent("info", "diagnostics.started", {
      host: "127.0.0.1",
      port: config.localDiagPort,
    });
  });

  const shutdown = createShutdownHandler({
    servers: [server, diagServer],
    stopWatcher: () => {
      alertEvaluator.stop();
      kanbanWatcher.stop();
      sleepGuard.stop();
      clearInterval(sleepGuardTimer);
      stopScheduledBackups();
      clearInterval(pruneTimer);
      clearInterval(reconcileTimer);
    },
    closeStore: () => store.close(),
    exit: (code) => process.exit(code),
    log: logEvent,
  });
  shutdownRef = shutdown;

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("unhandledRejection", (reason) => {
    const count = incrementUnhandledRejections();
    logEvent("error", "server.unhandled_rejection", {
      error: reason instanceof Error ? reason.message : String(reason),
      count,
    });
  });
  process.on("uncaughtException", (err) => {
    logEvent("error", "server.uncaught_exception", { error: err.message });
    // Drain through the same graceful sequence (servers + store) instead of
    // exiting mid-request; crash semantics preserved via exit code 1.
    void shutdown("uncaughtException", 1);
  });
}

main().catch((err) => {
  logEvent("error", "server.fatal", {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
