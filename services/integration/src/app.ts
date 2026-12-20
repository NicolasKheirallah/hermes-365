import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, type Dirent } from "node:fs";
import { dirname, extname, resolve, sep } from "node:path";
import { constants as zlibConstants, brotliCompress, brotliCompressSync, gzip, gzipSync } from "node:zlib";
import { promisify } from "node:util";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { registerExactSecretsForRedaction } from "@hermes365/auth";
import { buildOpenApiDocument } from "@hermes365/contracts";
import { TeamsBotHandler, type TeamsActivity } from "@hermes365/teams-adapter";
import { logEvent } from "./logger.js";
import { computeSystemAlerts, readBackupStats } from "./system-alerts.js";
import {
  createApiContext,
  handleError,
  type ApiHealthContext,
  type AuthenticatedRequest,
  type IntegrationAppDeps,
} from "./routes/context.js";
import { registerAgentsRoutes } from "./routes/agents.js";
import { buildDiagApp } from "./routes/diag.js";
import { registerDiscussionsRoutes } from "./routes/discussions.js";
import { registerM365Routes } from "./routes/m365.js";
import { registerM365MeetingRoutes } from "./routes/m365-meetings.js";
import { registerM365WebhookRoutes } from "./routes/m365-webhooks.js";
import { registerWorkIQRoutes } from "./routes/workiq.js";
import { registerKanbanBoardsRoutes } from "./routes/kanban-boards.js";
import { registerKanbanRoutes } from "./routes/kanban.js";
import { registerProjectsRoutes } from "./routes/projects.js";
import { registerRunsRoutes } from "./routes/runs.js";
import { registerSystemRoutes } from "./routes/system.js";

export type { AuthenticatedRequest, IntegrationAppDeps } from "./routes/context.js";

export function createIntegrationApp(deps: IntegrationAppDeps): {
  app: Express;
  diagApp: Express;
  localDiagToken: string;
  /** Exposed for the startup/periodic reconciler's suspended-delivery pass. */
  botHandler: TeamsBotHandler;
  broadcastEvent: (event: { type: string; payload: Record<string, unknown> }) => void;
  /** Live health context (dbIntegrity mutated in place on refresh); consumed by the alert evaluator in index.ts. */
  health: ApiHealthContext;
} {
  // Exact-match scrubbing of this deployment's own secrets at every Teams
  // delivery boundary (audit SEC-9); idempotent across app constructions.
  registerExactSecretsForRedaction([
    deps.config.hermesApiServerKey,
    deps.config.botAppPassword,
    deps.config.entraAgentClientSecret ?? "",
  ]);
  const ctx = createApiContext(deps);
  const {
    events: { broadcastEvent },
    profiles: { cliBridge, getProfiles },
    auth: { requireEntraAuth },
  } = ctx;
  const app = express();

  const botHandler = new TeamsBotHandler({
    store: deps.store,
    allowlist: deps.allowlist,
    hermesClient: deps.hermesClient,
    getProfiles,
    defaultChiefOfStaffSlug: deps.config.defaultChiefOfStaffSlug,
    proactiveSender: deps.proactiveSender,
    publicBaseUrl: deps.config.publicBaseUrl,
    approvalTtlSeconds: deps.config.approvalTtlSeconds,
    resolveRole: (oid) => deps.store.getPrincipal(oid)?.role ?? "owner",
    tenantId: deps.config.allowedTenantId,
    maxConcurrentRuns: deps.config.maxConcurrentRuns,
    attachmentQuarantineDir: resolve(dirname(deps.config.dbPath), "attachments"),
    onEvent: broadcastEvent,
    onCreateKanbanTask: async (params) => {
      await cliBridge.createKanbanTask(params);
    },
    onPauseResume: async (action) => {
      if (action === "pause") await cliBridge.pauseHermes();
      else await cliBridge.resumeHermes();
    },
    onRestartGateway: async () => {
      await cliBridge.restartGateway();
    },
    getSystemStatus: async () => {
      const tunnel = await deps.tunnelProvider.probeStatus();
      const backups = readBackupStats(deps.config.dbPath);
      const alerts = computeSystemAlerts({
        dbIntegrityOk: ctx.health.dbIntegrity.ok,
        scheduledBackupCount: backups.scheduledBackupCount,
        newestScheduledBackupMs: backups.newestScheduledBackupMs,
        deadLetteredApprovals: deps.store.countDeadLetteredApprovals(),
        watcherFailingBoards: deps.getKanbanWatcherState?.()?.failingBoards ?? null,
        unhandledRejections: deps.getUnhandledRejectionCount?.() ?? 0,
      });
      return {
        uptimeMs: Math.round(process.uptime() * 1000),
        tunnelProvider: tunnel.provider,
        tunnelConnected: tunnel.connected,
        activeRuns: deps.store.listActiveRuns().filter((r) => r.status !== "pending").length,
        alerts,
      };
    },
    forwardApprovalDecision: ctx.approvals.forwardApprovalDecision,
    updateApprovalCard: ctx.approvals.updateApprovalCard,
  });

  // Security headers & correlation ID middleware
  app.use((req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const corr = (req.headers["x-correlation-id"] as string | undefined) || randomUUID();
    req.correlationId = corr;
    res.setHeader("X-Correlation-Id", corr);
    // HSTS whenever the public ingress is TLS (tunnel mode); loopback-only
    // http deployments gain nothing and browsers ignore it there anyway.
    if (deps.config.tunnelProvider !== "none") {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    // Authenticated API responses (incl. owner approval nonces, audit CSV)
    // must never be heuristically cached by browsers/proxies (audit SEC-5).
    // Static /app assets keep their own caching headers.
    if (req.path.startsWith("/api/")) {
      res.setHeader("Cache-Control", "no-store");
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https:",
        "font-src 'self' data:",
        "connect-src 'self' https://login.microsoftonline.com https://graph.microsoft.com https://workiq.svc.cloud.microsoft https://res.cdn.office.net",
        "frame-ancestors https://teams.microsoft.com https://*.teams.microsoft.com https://*.cloud.microsoft https://*.office.com",
      ].join("; "),
    );
    const startedAt = Date.now();
    res.on("finish", () => {
      // Expected signed-out traffic (401 with no Authorization header, since the
      // SPA polls health/agents/projects while showing Sign-in) logs at
      // debug, not warn: it is routine client state, not an attack signal.
      // Present-but-invalid credentials stay warn.
      const isExpectedSignedOut = res.statusCode === 401 && !req.headers.authorization;
      const level = res.statusCode >= 500 ? "error" : res.statusCode >= 400 && !isExpectedSignedOut ? "warn" : "debug";
      logEvent(level, "http.request", {
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Date.now() - startedAt,
        correlationId: corr,
      });
    });
    next();
  });

  // Strict 1 MB JSON body limit
  app.use(express.json({ limit: "1mb" }));

  if (deps.config.trustProxy) {
    app.set("trust proxy", true);
  }

  // Sliding-window rate limiter (120 req/min per IP pre-auth; 300/min per
  // authenticated OID in requireEntraAuth). Entries are swept so the maps
  // stay bounded behind the tunnel.
  const sweepWindowMap = (map: Map<string, { count: number; resetAt: number }>): void => {
    const now = Date.now();
    for (const [key, entry] of map) {
      if (now > entry.resetAt) map.delete(key);
    }
  };
  const hits = new Map<string, { count: number; resetAt: number }>();
  // (Per-OID limiting lives in routes/auth-guards.ts; this IP map is the only
  // rate-limit state owned here.)
  const sweepTimer = setInterval(() => {
    sweepWindowMap(hits);
  }, 60_000);
  sweepTimer.unref?.();
  const rateLimitExceeded = (
    map: Map<string, { count: number; resetAt: number }>,
    key: string,
    limit: number,
  ): boolean => {
    const now = Date.now();
    if (map.size > 5_000) sweepWindowMap(map);
    const entry = map.get(key);
    if (!entry || now > entry.resetAt) {
      map.set(key, { count: 1, resetAt: now + 60_000 });
      return false;
    }
    entry.count += 1;
    return entry.count > limit;
  };
  app.use((req: Request, res: Response, next: NextFunction) => {
    // Probe endpoints stay limiter-exempt: /readyz work is cache-bounded
    // (5s capability probe + dedupe), and a 429 there breaks readiness
    // semantics (contract is 200/503 booleans only).
    if (req.path === "/healthz" || req.path === "/readyz") return next();
    // The public SPA shell (index + hashed immutable assets under /app/*)
    // must load before sign-in and carries no auth surface; counting its
    // ~15 requests per page load against the pre-auth budget 429s legitimate
    // sign-in flows (and NAT-shared office IPs) instead of attackers. All
    // API/bot surfaces below stay limited.
    if ((req.method === "GET" || req.method === "HEAD") && (req.path === "/app" || req.path.startsWith("/app/"))) {
      return next();
    }
    // Per-client derivation (audit SEC-6): behind the loopback tunnel every
    // remote client otherwise shares the 127.0.0.1 bucket, so one flood
    // 429s everyone. Honour X-Forwarded-For ONLY when the socket peer is
    // loopback (the local tunnel proxy) and trustProxy is off (when on,
    // Express req.ip already applies XFF). Take the LAST valid hop: proxies
    // append the real client after any client-supplied entries, so the
    // first hop is attacker-spoofable. Hops are shape-validated and length
    // capped so bucket keys stay bounded. Buckets are split by route class
    // so a bot-path flood cannot consume the API budget.
    let clientKey = req.ip ?? "unknown";
    if (!deps.config.trustProxy) {
      const remote = req.socket.remoteAddress ?? "";
      const loopbackPeer = remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
      if (loopbackPeer) {
        const xff = req.headers["x-forwarded-for"];
        const hops = (Array.isArray(xff) ? xff.join(",") : (xff ?? ""))
          .split(",")
          .map((h) => h.trim())
          .filter((h) => h.length > 0 && h.length <= 45 && /^[0-9a-fA-F:.]+$/.test(h) && /[.:]/.test(h));
        const lastHop = hops[hops.length - 1];
        if (lastHop) clientKey = lastHop;
      }
    }
    const bucket = req.path.startsWith("/api/messages") ? "bot" : "api";
    if (rateLimitExceeded(hits, `${bucket}:${clientKey}`, 120)) {
      res.status(429).json({ error: "Rate limit exceeded" });
      return;
    }
    next();
  });

  // Browser-origin guard for authenticated API calls: token auth already
  // prevents classic CSRF (custom Authorization header, no cookies), and
  // this rejects unexpected cross-origin browser callers explicitly.
  app.use("/api/v1", (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (!origin) return next();
    try {
      const host = new URL(origin).hostname.toLowerCase();
      const reqHost = (req.headers.host ?? "").split(":")[0]?.toLowerCase();
      const allowed =
        host === reqHost ||
        host === "localhost" ||
        host === "127.0.0.1" ||
        host === "teams.microsoft.com" ||
        host.endsWith(".teams.microsoft.com") ||
        host.endsWith(".cloud.microsoft") ||
        host.endsWith(".office.com");
      if (!allowed) {
        res.status(403).json({ error: "Origin not allowed" });
        return;
      }
    } catch {
      res.status(403).json({ error: "Origin not allowed" });
      return;
    }
    next();
  });

  // Minimal public liveness probe (never leaks internal versions/paths)
  app.get("/healthz", (_req: Request, res: Response) => {
    res.json({ status: "ok" });
  });

  // Tokenless readiness: booleans only (no versions, paths, or identifiers).
  app.get("/readyz", async (_req: Request, res: Response) => {
    try {
      ctx.health.refreshDbIntegrityIfStale();
      const hermes = await deps.hermesClient.probeCapabilities();
      if (!hermes.gatewayReachable) {
        res.status(503).json({ status: "not_ready", hermesReachable: false, dbIntegrityOk: ctx.health.dbIntegrity.ok });
        return;
      }
      if (!ctx.health.dbIntegrity.ok) {
        res.status(503).json({ status: "not_ready", hermesReachable: true, dbIntegrityOk: false });
        return;
      }
      res.json({ status: "ready", hermesReachable: true, dbIntegrityOk: true });
    } catch {
      res.status(503).json({ status: "not_ready", hermesReachable: false });
    }
  });

  // Public non-secret OAuth client config for Teams Tab & Web SPA MSAL NAA bootstrap
  app.get("/app-config.json", (_req: Request, res: Response) => {
    let publicHost = "";
    try {
      publicHost = new URL(deps.config.publicBaseUrl).host;
    } catch {
      publicHost = "";
    }
    res.json({
      entraClientId: deps.config.entraClientId,
      entraTenantId: deps.config.entraTenantId,
      publicHost,
    });
  });

  // Serve built React + Fluent UI v9 SPA (Teams Tab & Standalone Web) under /app/*
  // Teams manifest privacy/terms URLs point at the deployment root
  // (/privacy, /terms). Serve real documents there instead of the SPA shell
  // so store/Admin validation sees actual policy text. Public, unauthenticated.
  const legalPage = (title: string, bodyHtml: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>${title} — Hermes 365</title>
<style>body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;max-width:720px;margin:40px auto;padding:0 20px;line-height:1.6;color:#242424}h1{font-size:24px}h2{font-size:17px;margin-top:28px}@media (prefers-color-scheme: dark){body{color:#e0e0e0;background:#1b1b1f}}@media (forced-colors: active){body{background:Canvas;color:CanvasText}}</style>
</head>
<body>
<h1>${title}</h1>
${bodyHtml}
</body>
</html>`;
  app.get("/privacy", (_req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.send(
      legalPage(
        "Privacy Policy",
        `<p>Hermes 365 is a self-hosted workspace automation tool operated by your organization. This notice describes how this instance handles data.</p>
<h2>Data processed</h2>
<p>Account identifiers from Microsoft Entra ID (sign-in claims), project and task data you create in Hermes 365, audit events, and content you choose to publish or draft through Microsoft Graph (SharePoint documents, Outlook drafts, Planner tasks). Delegated Microsoft Graph access tokens are forwarded per-request from your browser session and are not stored by this service.</p>
<h2>Where data lives</h2>
<p>Data is stored on the host running this instance (local database and backups under the operator's control). Nothing is sold, and no advertising or cross-site tracking is performed. Microsoft Graph calls go directly to Microsoft 365 under your delegated permissions.</p>
<h2>Access control</h2>
<p>Access is restricted to allow-listed Microsoft Entra users authenticated fail-closed on every API call. Approval and audit records are retained in the local database for the operator's review.</p>
<h2>Your choices</h2>
<p>Workspace owners can export or delete local data through the operator's own host tooling. Revoking Microsoft consent in your Microsoft account immediately cuts off Graph access for this app registration.</p>`,
      ),
    );
  });
  app.get("/terms", (_req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.send(
      legalPage(
        "Terms of Use",
        `<p>By using this Hermes 365 instance you agree to these terms, set by the organization operating it.</p>
<h2>Acceptable use</h2>
<p>Use Hermes 365 only for your organization's authorized work. Agent actions that change files, publish content, or send notifications require the approvals configured by your workspace owners; you are responsible for reviewing them.</p>
<h2>Automation and approvals</h2>
<p>Automated agents act under delegated permissions you grant. Content produced by agents may be inaccurate — review before relying on or publishing it. Outlook drafts created here are never auto-sent.</p>
<h2>Availability</h2>
<p>This service is provided "as is" without warranties. The operator may suspend access for abuse, security, or maintenance.</p>
<h2>Third-party services</h2>
<p>Microsoft 365, Microsoft Graph, and Hermes are services of their respective providers, subject to their terms. Revoking consent or removing allow-list access ends your use of connected features.</p>`,
      ),
    );
  });

  const webDistDir = deps.webDistDir ?? resolve(process.cwd(), "apps/web/dist");
  if (existsSync(webDistDir)) {
    // Compressed (Brotli preferred, gzip fallback) for immutable hashed
    // assets only (mounted on /app/assets, before express.static). HTML
    // under /app itself stays uncompressed via the static handler below
    // (index.html is ~1.7KB), /api/* JSON and SSE are never touched, and
    // anything ineligible falls through to express.static.
    const compressibleContentTypes = new Map<string, string>([
      [".js", "text/javascript; charset=utf-8"],
      [".css", "text/css; charset=utf-8"],
      [".html", "text/html; charset=utf-8"],
      [".json", "application/json; charset=utf-8"],
      [".svg", "image/svg+xml"],
      [".txt", "text/plain; charset=utf-8"],
      [".xml", "application/xml; charset=utf-8"],
    ]);
    const resolvedWebDistDir = resolve(webDistDir);
    const resolvedAssetsDir = resolve(webDistDir, "assets");
    type CompressionCacheEntry = {
      stamp: string;
      etag: string;
      contentType: string;
      mtime: Date;
      encoding: "br" | "gzip";
      body: Buffer;
    };
    const compressionCache = new Map<string, CompressionCacheEntry>();
    const MAX_COMPRESSION_CACHE_ENTRIES = 512;
    // Single compress-and-cache path shared by the lazy middleware below and
    // the boot-time pre-warm: same stat stamp/ETag, same LRU eviction.
    // Returns null when the file cannot be stat'ed/read (caller falls through
    // to express.static exactly as before).
    const getOrCompressEntry = (
      filePath: string,
      encoding: "br" | "gzip",
      contentType: string,
    ): CompressionCacheEntry | null => {
      let stat: ReturnType<typeof statSync>;
      try {
        stat = statSync(filePath);
      } catch {
        return null;
      }
      if (!stat.isFile()) return null;
      const stamp = `${stat.mtimeMs}:${stat.size}`;
      // Cache per variant: the same weak stat ETag is reused for both
      // encodings (Vary: Accept-Encoding separates the variants, as it did
      // for gzip in round 4); only the cache key/body differ per encoding.
      const cacheKey = `${encoding}:${filePath}`;
      const cached = compressionCache.get(cacheKey);
      if (cached && cached.stamp === stamp) {
        // Refresh recency for simple LRU eviction.
        compressionCache.delete(cacheKey);
        compressionCache.set(cacheKey, cached);
        return cached;
      }
      let raw: Buffer;
      try {
        raw = readFileSync(filePath);
      } catch {
        return null;
      }
      const entry: CompressionCacheEntry = {
        stamp,
        etag: `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`,
        contentType,
        mtime: stat.mtime,
        encoding,
        // Brotli quality 11 is the slowest setting, but hashed assets are
        // compressed once and then served from cache as immutable, since the
        // one-time cost buys the smallest wire size on every load.
        body:
          encoding === "br"
            ? brotliCompressSync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 } })
            : gzipSync(raw, { level: zlibConstants.Z_BEST_COMPRESSION }),
      };
      if (compressionCache.size >= MAX_COMPRESSION_CACHE_ENTRIES) {
        const oldest = compressionCache.keys().next().value;
        if (oldest !== undefined) compressionCache.delete(oldest);
      }
      compressionCache.set(cacheKey, entry);
      return entry;
    };
    // Async twin of getOrCompressEntry for warmup only: identical stamp/
    // ETag/eviction semantics, but compression runs on the libuv pool so a
    // Brotli-q11 pass over the vendor chunk (~0.45s sync) cannot stall the
    // event loop (measured round 16: sync warmup starved bot-flow timers).
    const brotliCompressAsync = promisify(brotliCompress);
    const gzipAsync = promisify(gzip);
    const warmAsset = async (filePath: string, encoding: "br" | "gzip", contentType: string): Promise<boolean> => {
      try {
        const stat = statSync(filePath);
        if (!stat.isFile()) return false;
        const stamp = `${stat.mtimeMs}:${stat.size}`;
        const cacheKey = `${encoding}:${filePath}`;
        const cached = compressionCache.get(cacheKey);
        if (cached && cached.stamp === stamp) {
          compressionCache.delete(cacheKey);
          compressionCache.set(cacheKey, cached);
          return true;
        }
        const raw = readFileSync(filePath);
        const body =
          encoding === "br"
            ? await brotliCompressAsync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 } })
            : await gzipAsync(raw, { level: zlibConstants.Z_BEST_COMPRESSION });
        const entry: CompressionCacheEntry = {
          stamp,
          etag: `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`,
          contentType,
          mtime: stat.mtime,
          encoding,
          body,
        };
        if (compressionCache.size >= MAX_COMPRESSION_CACHE_ENTRIES) {
          const oldest = compressionCache.keys().next().value;
          if (oldest !== undefined) compressionCache.delete(oldest);
        }
        compressionCache.set(cacheKey, entry);
        return true;
      } catch {
        return false;
      }
    };
    // Boot-time pre-warm of the immutable hashed assets: without it the
    // first visitor of a cold server pays synchronous Brotli-q11
    // compression on the event loop (~0.27-0.46s measured on the entry and
    // vendor chunks, round 16 pre-change). listen() lives in index.ts, so
    // scheduling here via setImmediate with one variant per macrotask lets
    // listen/healthz proceed between files instead of blocking on the
    // whole walk. The lazy middleware path stays the fallback for
    // anything missed, unreadable, or changed on disk after boot.
    const MAX_WARMUP_FILES = 256; // both variants of 256 files fill the 512-entry cache exactly
    const WARMUP_DEADLINE_MS = 30_000;
    const scheduleAssetCompressionWarmup = (): void => {
      type WarmupTask = { filePath: string; encoding: "br" | "gzip"; contentType: string };
      const tasks: WarmupTask[] = [];
      let collected = false;
      let startedAt = Date.now();
      let index = 0;
      let warmed = 0;
      const step = (): void => {
        try {
          if (!collected) {
            collected = true;
            startedAt = Date.now();
            const found: Array<{ filePath: string; size: number }> = [];
            const walk = (dir: string): void => {
              let dirents: Dirent[];
              try {
                dirents = readdirSync(dir, { withFileTypes: true });
              } catch {
                return;
              }
              for (const dirent of dirents) {
                const fullPath = resolve(dir, dirent.name);
                if (dirent.isDirectory()) {
                  walk(fullPath);
                } else if (dirent.isFile()) {
                  if (!compressibleContentTypes.has(extname(dirent.name).toLowerCase())) continue;
                  try {
                    const fileStat = statSync(fullPath);
                    if (fileStat.isFile()) found.push({ filePath: fullPath, size: fileStat.size });
                  } catch {
                    // Unreadable entry: skip silently, lazy path remains.
                  }
                }
              }
            };
            walk(resolvedAssetsDir);
            // Largest (most expensive to compress, and the entry/vendor
            // chunks browsers request first) warm first if the caps ever bite.
            found.sort((a, b) => b.size - a.size || a.filePath.localeCompare(b.filePath));
            for (const { filePath } of found.slice(0, MAX_WARMUP_FILES)) {
              const contentType = compressibleContentTypes.get(extname(filePath).toLowerCase());
              if (!contentType) continue;
              tasks.push({ filePath, encoding: "br", contentType });
              tasks.push({ filePath, encoding: "gzip", contentType });
            }
            if (tasks.length === 0) return;
          }
          if (tasks.length === 0) return;
          if (index >= tasks.length) {
            logEvent("info", "assets.compression_warmup_complete", {
              variantsWarmed: warmed,
              variantsTotal: tasks.length,
              durationMs: Date.now() - startedAt,
            });
            return;
          }
          if (Date.now() - startedAt > WARMUP_DEADLINE_MS) {
            logEvent("info", "assets.compression_warmup_capped", {
              variantsWarmed: warmed,
              variantsTotal: tasks.length,
              durationMs: Date.now() - startedAt,
            });
            return;
          }
          const task = tasks[index++];
          if (task) {
            // Async compression keeps the event loop free while this variant
            // compresses; the next macrotask is scheduled on settle. The
            // completion/capped branch at the top of the next step logs and
            // stops the chain.
            void warmAsset(task.filePath, task.encoding, task.contentType)
              .then((ok) => {
                if (ok) warmed += 1;
              })
              .catch(() => undefined)
              .finally(() => {
                if (collected) setImmediate(step);
              });
            return;
          }
        } catch {
          // Warmup must never throw; the lazy middleware path stays correct.
        }
        // Always schedule the next macrotask once collected (unless a return
        // above ended warmup): the completion/capped branch at the top of
        // the next step is what logs and stops the chain.
        if (collected) setImmediate(step);
      };
      try {
        setImmediate(step);
      } catch {
        // Scheduling itself must never break app construction.
      }
    };
    app.use("/app/assets", (req: Request, res: Response, next: NextFunction) => {
      if (req.method !== "GET" && req.method !== "HEAD") return next();
      if (req.headers.range) return next();
      const acceptEncodingParts = (req.headers["accept-encoding"] ?? "").toLowerCase().split(",");
      const acceptsEncoding = (name: string): boolean =>
        acceptEncodingParts.some((part) => {
          const [token, ...params] = part.split(";");
          if (token?.trim() !== name) return false;
          return !params.some((param) => param.trim().replace(/\s/g, "") === "q=0");
        });
      // Prefer Brotli whenever offered (q != 0); gzip-only clients keep the
      // exact round-4 behavior below via the same token/q parsing.
      const encoding: "br" | "gzip" | null = acceptsEncoding("br") ? "br" : acceptsEncoding("gzip") ? "gzip" : null;
      if (!encoding) return next();
      let decodedPath: string;
      try {
        decodedPath = decodeURIComponent(req.path);
      } catch {
        return next();
      }
      const relativeWithinAssets = decodedPath.replace(/^\/+/, "");
      if (!relativeWithinAssets) return next();
      const contentType = compressibleContentTypes.get(extname(relativeWithinAssets).toLowerCase());
      if (!contentType) return next();
      // req.path here is relative to the /app/assets mount; resolve it as
      // assets/<relative> under the dist dir and reject any escape.
      const filePath = resolve(webDistDir, `assets/${relativeWithinAssets}`);
      if (!filePath.startsWith(resolvedWebDistDir + sep)) return next();
      if (!filePath.startsWith(resolvedAssetsDir + sep)) return next();
      const entry = getOrCompressEntry(filePath, encoding, contentType);
      if (!entry) return next();
      res.setHeader("Content-Type", entry.contentType);
      res.setHeader("Content-Encoding", entry.encoding);
      res.setHeader("Vary", "Accept-Encoding");
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.setHeader("Content-Length", entry.body.length);
      res.setHeader("ETag", entry.etag);
      res.setHeader("Last-Modified", entry.mtime.toUTCString());
      if (req.headers["if-none-match"] === entry.etag) {
        res.status(304).end();
        return;
      }
      res.status(200);
      if (req.method === "HEAD") {
        res.end();
      } else {
        res.end(entry.body);
      }
    });
    scheduleAssetCompressionWarmup();
    // Hashed assets are immutable; HTML is no-cache so redeploys take effect
    // on next load instead of stranding tabs on a stale index/chunk graph.
    app.use(
      "/app",
      express.static(webDistDir, {
        // The dist dir may legitimately live under a dot-path (e.g.
        // ~/.local/share/... checkouts); `send` otherwise 404s every asset.
        dotfiles: "allow",
        index: "index.html",
        setHeaders: (res, filePath) => {
          if (filePath.includes("/assets/")) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          } else if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      }),
    );
    app.get("/app/{*splat}", (req: Request, res: Response) => {
      // Missing build assets must 404, not fall back to index.html: stale
      // tabs after a redeploy request renamed chunks, and text/html in a
      // module script surfaces as a MIME-type error instead of a clean
      // chunk-load failure the ErrorBoundary handles with a reload prompt.
      if (req.path.startsWith("/app/assets/")) {
        res.status(404).json({ error: "Not found" });
        return;
      }
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(resolve(webDistDir, "index.html"), { dotfiles: "allow" });
    });
  }

  // Bot Framework webhook ingress (/api/messages)
  app.post("/api/messages", async (req: Request, res: Response) => {
    try {
      // Fail closed: without a wired Bot Framework JWT verifier, never trust
      // bearer presence or tenant/oid fields supplied in the JSON body.
      if (!deps.verifyBotRequest) {
        res
          .status(503)
          .json({ error: "Bot webhook is not configured (BOT_APP_ID/BOT_APP_PASSWORD/BOT_TENANT_ID required)" });
        return;
      }
      await deps.verifyBotRequest(req);
      const result = await botHandler.handleActivity(req.body as TeamsActivity);
      res.status(result.status).json(result.body);
    } catch (err) {
      handleError(err, res, (req as AuthenticatedRequest).correlationId);
    }
  });

  app.get("/api/v1/openapi.json", requireEntraAuth, (_req: AuthenticatedRequest, res: Response) => {
    res.json(buildOpenApiDocument(deps.config.publicBaseUrl));
  });

  app.get("/api/v1/health", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    res.json(
      await ctx.health.buildDetailedHealth(
        req.principal ? { oid: req.principal.oid, role: req.principal.role } : undefined,
      ),
    );
  });

  registerRunsRoutes(app, ctx);
  registerAgentsRoutes(app, ctx);
  registerKanbanBoardsRoutes(app, ctx);
  registerKanbanRoutes(app, ctx);
  registerProjectsRoutes(app, ctx);
  registerDiscussionsRoutes(app, ctx);
  registerM365Routes(app, ctx);
  registerM365MeetingRoutes(app, ctx);
  registerM365WebhookRoutes(app, ctx);
  registerWorkIQRoutes(app, ctx);
  registerSystemRoutes(app, ctx);

  const { diagApp, localDiagToken } = buildDiagApp(ctx);
  return { app, diagApp, localDiagToken, botHandler, broadcastEvent, health: ctx.health };
}
