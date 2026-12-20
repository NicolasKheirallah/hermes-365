import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

/** Operator-configured token prices: USD per 1K tokens, keyed by exact model id. */
export const TokenPriceSchema = z
  .object({
    input: z.number().nonnegative().finite(),
    output: z.number().nonnegative().finite(),
    cacheRead: z.number().nonnegative().finite().optional(),
    cacheWrite: z.number().nonnegative().finite().optional(),
  })
  .strict();
export type TokenPrices = Record<string, z.infer<typeof TokenPriceSchema>>;

function parseTokenPrices(raw: string | undefined): TokenPrices | undefined {
  if (!raw) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      'HERMES365_TOKEN_PRICES_JSON is not valid JSON (expected e.g. {"<model-id>":{"input":0.5,"output":1.5}})',
    );
  }
  return parsed as TokenPrices; // shape validated by ConfigSchema below
}

const ZERO_GUID = "00000000-0000-0000-0000-000000000000";

const GUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/**
 * Entra GUID, format-checked (deliberately not z.uuid(): Entra GUIDs are not
 * guaranteed to carry RFC-4122 version/variant nibbles). Placeholder
 * rejection is tunnel-aware in superRefine below.
 */
function realGuid(name: string) {
  return z.string().regex(GUID_RE, `${name} must be a GUID`);
}

const ConfigSchema = z
  .object({
    host: z.string().default("127.0.0.1"),
    port: z.coerce.number().int().min(1).max(65535).default(3978),
    localDiagPort: z.coerce.number().int().min(1).max(65535).default(3979),
    publicBaseUrl: z.string().url().default("http://127.0.0.1:3978"),
    hermesHome: z.string().default(join(homedir(), ".hermes")),
    hermesGatewayUrl: z.string().url().default("http://127.0.0.1:8642"),
    hermesApiServerKey: z.string().min(16, "HERMES_API_SERVER_KEY must be at least 16 characters"),
    defaultChiefOfStaffSlug: z.string().default("chief-of-staff"),
    dbPath: z.string().default(join(homedir(), ".hermes365", "hermes365.db")),
    entraTenantId: realGuid("ENTRA_TENANT_ID"),
    entraClientId: realGuid("ENTRA_CLIENT_ID"),
    allowedTenantId: realGuid("ALLOWED_TENANT_ID"),
    allowedUserOids: z
      .array(realGuid("ALLOWED_USER_OIDS entry"))
      .min(1, "ALLOWED_USER_OIDS must include at least one Entra Object ID"),
    botAppId: z
      .string()
      .refine((v) => v === "" || GUID_RE.test(v), "BOT_APP_ID must be a GUID when set")
      .default(""),
    botAppPassword: z.string().default(""),
    botTenantId: z
      .string()
      .refine((v) => v === "" || GUID_RE.test(v), "BOT_TENANT_ID must be a GUID when set")
      .default(""),
    tunnelProvider: z.enum(["tailscale", "cloudflare", "devtunnel", "none"]).default("tailscale"),
    maxConcurrentRuns: z.coerce.number().int().min(1).max(32).default(3),
    /** Cap on persistent `hermes kanban watch` child processes (stats polling still covers every board). */
    kanbanWatchMaxBoards: z.coerce.number().int().min(0).max(512).default(32),
    /** Optional operator price table ($/1K tokens by model id) for estimated cost surfacing. */
    tokenPrices: z.record(z.string(), TokenPriceSchema).optional(),
    approvalTtlSeconds: z.coerce.number().int().min(60).max(604_800).default(86_400),
    /** Max lifetime of one pinned run-event SSE stream (default 30m in the route). */
    runStreamMaxLifetimeMs: z.coerce.number().int().min(1_000).max(7_200_000).optional(),
    localDiagToken: z.string().min(16).optional(),
    trustProxy: z.boolean().default(false),
    logLevel: z.enum(["debug", "info", "warn", "error"]).default("info"),
    /** Optional Work IQ endpoints (GA June 2026); default to Microsoft's hosted endpoints. */
    workiqEnabled: z.boolean().optional(),
    workiqMcpUrl: z.string().url().optional(),
    workiqRestUrl: z.string().url().optional(),
    workiqA2aUrl: z.string().url().optional(),
    /** Optional Microsoft Entra Agent ID configuration for autonomous background Graph access. */
    entraAgentBlueprintId: z
      .string()
      .refine((v) => v === "" || GUID_RE.test(v), "ENTRA_AGENT_BLUEPRINT_ID must be a GUID when set")
      .optional(),
    entraAgentIdentityId: z
      .string()
      .refine((v) => v === "" || GUID_RE.test(v), "ENTRA_AGENT_IDENTITY_ID must be a GUID when set")
      .optional(),
    entraAgentClientSecret: z.string().optional(),
    entraAgentFicAssertionPath: z.string().optional(),
  })
  .superRefine((cfg, ctx) => {
    // All-zeros GUIDs are setup-wizard loopback placeholders: tolerated only in
    // loopback-only mode (TUNNEL_PROVIDER=none, never internet-facing). Behind
    // any tunnel they would fail opaquely at first auth instead of at startup.
    if (cfg.tunnelProvider !== "none") {
      const guidFields: Array<[string, string]> = [
        ["entraTenantId", cfg.entraTenantId],
        ["entraClientId", cfg.entraClientId],
        ["allowedTenantId", cfg.allowedTenantId],
        ...cfg.allowedUserOids.map((oid, i): [string, string] => [`allowedUserOids.${i}`, oid]),
        // Bot identity placeholders pass the startup "configured" gate then
        // fail opaquely at first bot verification — same failure class.
        ...(cfg.botAppId ? [["botAppId", cfg.botAppId] as [string, string]] : []),
        ...(cfg.botTenantId ? [["botTenantId", cfg.botTenantId] as [string, string]] : []),
      ];
      for (const [path, value] of guidFields) {
        if (value.toLowerCase() === ZERO_GUID) {
          ctx.addIssue({
            code: "custom",
            path: [path],
            message: `${path} must not be the all-zeros placeholder when TUNNEL_PROVIDER is not none`,
          });
        }
      }
    }
    // JWTs are validated against ENTRA_TENANT_ID as issuer; a different
    // ALLOWED_TENANT_ID would silently deny every legitimate user.
    if (cfg.allowedTenantId.toLowerCase() !== cfg.entraTenantId.toLowerCase()) {
      ctx.addIssue({
        code: "custom",
        path: ["allowedTenantId"],
        message: "ALLOWED_TENANT_ID must equal ENTRA_TENANT_ID (single-tenant app registration)",
      });
    }
    if (cfg.localDiagPort === cfg.port) {
      ctx.addIssue({
        code: "custom",
        path: ["localDiagPort"],
        message: "HERMES365_LOCAL_DIAG_PORT must differ from HERMES365_PORT",
      });
    }
    // Behind a tunnel the public base URL is the bot/API ingress: plain http
    // would leak Bot Framework secrets and Entra tokens on the wire.
    if (cfg.tunnelProvider !== "none" && !cfg.publicBaseUrl.startsWith("https://")) {
      ctx.addIssue({
        code: "custom",
        path: ["publicBaseUrl"],
        message: "HERMES365_PUBLIC_BASE_URL must use https:// unless TUNNEL_PROVIDER=none",
      });
    }
  });

export type IntegrationConfig = z.infer<typeof ConfigSchema>;

export function loadConfigFromEnv(env: NodeJS.ProcessEnv = process.env): IntegrationConfig {
  const oids = (env.ALLOWED_USER_OIDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  return ConfigSchema.parse({
    host: env.HERMES365_HOST,
    port: env.HERMES365_PORT,
    localDiagPort: env.HERMES365_LOCAL_DIAG_PORT,
    publicBaseUrl: env.HERMES365_PUBLIC_BASE_URL,
    hermesHome: env.HERMES_HOME,
    hermesGatewayUrl: env.HERMES_GATEWAY_URL,
    hermesApiServerKey: env.HERMES_API_SERVER_KEY,
    defaultChiefOfStaffSlug: env.HERMES_DEFAULT_CHIEF_OF_STAFF,
    dbPath: env.HERMES365_DB_PATH,
    entraTenantId: env.ENTRA_TENANT_ID,
    entraClientId: env.ENTRA_CLIENT_ID,
    allowedTenantId: env.ALLOWED_TENANT_ID ?? env.ENTRA_TENANT_ID,
    allowedUserOids: oids,
    botAppId: env.BOT_APP_ID ?? "",
    botAppPassword: env.BOT_APP_PASSWORD ?? "",
    botTenantId: env.BOT_TENANT_ID ?? env.ENTRA_TENANT_ID ?? "",
    tunnelProvider: env.TUNNEL_PROVIDER,
    maxConcurrentRuns: env.HERMES365_MAX_CONCURRENT_RUNS,
    kanbanWatchMaxBoards: env.HERMES365_KANBAN_WATCH_MAX_BOARDS,
    workiqEnabled: env.WORKIQ_ENABLED === "true" || env.WORKIQ_ENABLED === "1",
    workiqMcpUrl: env.WORKIQ_MCP_URL || undefined,
    workiqRestUrl: env.WORKIQ_REST_URL || undefined,
    workiqA2aUrl: env.WORKIQ_A2A_URL || undefined,
    entraAgentBlueprintId: env.ENTRA_AGENT_BLUEPRINT_ID ?? "",
    entraAgentIdentityId: env.ENTRA_AGENT_IDENTITY_ID ?? "",
    entraAgentClientSecret: env.ENTRA_AGENT_CLIENT_SECRET ?? "",
    entraAgentFicAssertionPath: env.ENTRA_AGENT_FIC_ASSERTION_PATH ?? "",
    tokenPrices: parseTokenPrices(env.HERMES365_TOKEN_PRICES_JSON),
    approvalTtlSeconds: env.HERMES365_APPROVAL_TTL_SECONDS,
    runStreamMaxLifetimeMs: env.HERMES365_RUN_STREAM_MAX_LIFETIME_MS,
    localDiagToken: env.HERMES365_LOCAL_DIAG_TOKEN || undefined,
    trustProxy: env.HERMES365_TRUST_PROXY === "true",
    logLevel: ["debug", "info", "warn", "error"].includes(env.HERMES365_LOG_LEVEL ?? "")
      ? env.HERMES365_LOG_LEVEL
      : undefined,
  });
}
