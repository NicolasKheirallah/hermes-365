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

const ConfigSchema = z.object({
  host: z.string().default("127.0.0.1"),
  port: z.coerce.number().int().min(1).max(65535).default(3978),
  localDiagPort: z.coerce.number().int().min(1).max(65535).default(3979),
  publicBaseUrl: z.string().url().default("http://127.0.0.1:3978"),
  hermesHome: z.string().default(join(homedir(), ".hermes")),
  hermesGatewayUrl: z.string().url().default("http://127.0.0.1:8642"),
  hermesApiServerKey: z.string().min(16, "HERMES_API_SERVER_KEY must be at least 16 characters"),
  defaultChiefOfStaffSlug: z.string().default("chief-of-staff"),
  dbPath: z.string().default(join(homedir(), ".hermes365", "hermes365.db")),
  entraTenantId: z.string().min(1, "ENTRA_TENANT_ID is required"),
  entraClientId: z.string().min(1, "ENTRA_CLIENT_ID is required"),
  allowedTenantId: z.string().min(1, "ALLOWED_TENANT_ID is required"),
  allowedUserOids: z.array(z.string().min(1)).min(1, "ALLOWED_USER_OIDS must include at least one Entra Object ID"),
  botAppId: z.string().default(""),
  botAppPassword: z.string().default(""),
  botTenantId: z.string().default(""),
  tunnelProvider: z.enum(["tailscale", "cloudflare", "devtunnel", "none"]).default("tailscale"),
  maxConcurrentRuns: z.coerce.number().int().min(1).max(32).default(3),
  /** Cap on persistent `hermes kanban watch` child processes (stats polling still covers every board). */
  kanbanWatchMaxBoards: z.coerce.number().int().min(0).max(512).default(32),
  /** Optional operator price table ($/1K tokens by model id) for estimated cost surfacing. */
  tokenPrices: z.record(z.string(), TokenPriceSchema).optional(),
  approvalTtlSeconds: z.coerce.number().int().min(60).max(604_800).default(86_400),
  localDiagToken: z.string().min(16).optional(),
  trustProxy: z.boolean().default(false),
  logLevel: z.enum(["debug", "info", "warn", "error"]).default("info"),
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
    tokenPrices: parseTokenPrices(env.HERMES365_TOKEN_PRICES_JSON),
    approvalTtlSeconds: env.HERMES365_APPROVAL_TTL_SECONDS,
    localDiagToken: env.HERMES365_LOCAL_DIAG_TOKEN || undefined,
    trustProxy: env.HERMES365_TRUST_PROXY === "true",
    logLevel: ["debug", "info", "warn", "error"].includes(env.HERMES365_LOG_LEVEL ?? "")
      ? env.HERMES365_LOG_LEVEL
      : undefined,
  });
}
