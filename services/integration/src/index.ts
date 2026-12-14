import { AllowlistPolicy, EntraJwtVerifier } from "@hermes365/auth";
import { HermesGatewayClient } from "@hermes365/hermes-client";
import { Hermes365Store } from "@hermes365/persistence";
import {
  BotFrameworkJwtVerifier,
  BotFrameworkProactiveSender,
  type OutgoingTeamsMessage,
  type ProactiveSender,
} from "@hermes365/teams-adapter";
import { createIntegrationApp } from "./app.js";
import { loadConfigFromEnv } from "./config.js";
import { ConfiguredTunnelProvider } from "./tunnel.js";

class LocalFallbackProactiveSender implements ProactiveSender {
  async send(message: OutgoingTeamsMessage): Promise<void> {
    console.log(
      JSON.stringify({
        level: "warn",
        event: "teams.proactive.skipped_unconfigured_bot",
        conversationId: message.conversationId,
        hasCard: Boolean(message.card),
      })
    );
  }
}

async function main(): Promise<void> {
  const config = loadConfigFromEnv();
  const store = new Hermes365Store(config.dbPath);
  const allowlist = new AllowlistPolicy({
    allowedTenantId: config.allowedTenantId,
    allowedUserOids: config.allowedUserOids,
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
  });
  const hermesClient = new HermesGatewayClient({
    baseUrl: config.hermesGatewayUrl,
    apiServerKey: config.hermesApiServerKey,
  });
  const tunnelProvider = new ConfiguredTunnelProvider(config.tunnelProvider, config.publicBaseUrl);

  const botConfigured = Boolean(config.botAppId && config.botAppPassword && config.botTenantId);
  const botJwtVerifier = config.botAppId
    ? new BotFrameworkJwtVerifier({ botAppId: config.botAppId })
    : null;
  const proactiveSender: ProactiveSender = botConfigured
    ? new BotFrameworkProactiveSender({
        botAppId: config.botAppId,
        botAppPassword: config.botAppPassword,
        botTenantId: config.botTenantId,
      })
    : new LocalFallbackProactiveSender();

  const { app, diagApp } = createIntegrationApp({
    config,
    store,
    hermesClient,
    jwtVerifier,
    allowlist,
    tunnelProvider,
    proactiveSender,
    verifyBotRequest: botJwtVerifier
      ? async (req) => {
          await botJwtVerifier.verifyAuthorizationHeader(req.headers.authorization);
        }
      : undefined,
  });

  const server = app.listen(config.port, config.host, () => {
    console.log(
      JSON.stringify({
        level: "info",
        event: "server.started",
        host: config.host,
        port: config.port,
        tunnelProvider: config.tunnelProvider,
        botFrameworkVerified: Boolean(botJwtVerifier),
        proactiveDeliveryEnabled: botConfigured,
      })
    );
  });

  const diagServer = diagApp.listen(config.localDiagPort, "127.0.0.1", () => {
    console.log(
      JSON.stringify({
        level: "info",
        event: "diagnostics.started",
        host: "127.0.0.1",
        port: config.localDiagPort,
      })
    );
  });

  const shutdown = (): void => {
    console.log(JSON.stringify({ level: "info", event: "server.shutting_down" }));
    server.close();
    diagServer.close();
    store.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(JSON.stringify({ level: "fatal", error: err instanceof Error ? err.message : String(err) }));
  process.exit(1);
});
