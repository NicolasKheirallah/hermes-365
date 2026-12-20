import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Express, Request, Response } from "express";
import { MicrosoftGraphClient } from "@hermes365/microsoft-graph";
import { CreateGraphSubscriptionBodySchema, RenewGraphSubscriptionBodySchema } from "@hermes365/contracts";
import { handleError, type ApiContext, type AuthenticatedRequest } from "./context.js";

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

/**
 * Microsoft Graph Change Notifications (webhooks) + Delta Sync + Bot Feedback telemetry routes.
 */
export function registerM365WebhookRoutes(app: Express, ctx: ApiContext): void {
  const {
    deps,
    auditMutation,
    getGraphToken,
    events: { broadcastEvent },
    auth: { requireEntraAuth, requireOwner },
  } = ctx;

  // Graph webhook ingress (public HTTPS endpoint behind Tailscale Funnel).
  // Security:
  // 1. Handshake (?validationToken=...) echoes plain text only (escaped / text/plain).
  // 2. Every notification item MUST carry a subscriptionId + clientState whose SHA-256
  //    matches the persisted client_state_hash in SQLite (constant-time comparison).
  // 3. Notifications are advisory triggers only — never trusted for privileged actions.
  app.post("/api/graph-webhooks", (req: Request, res: Response) => {
    const validationToken = req.query.validationToken;
    if (typeof validationToken === "string" && validationToken.length > 0 && validationToken.length <= 2048) {
      res.status(200).type("text/plain").send(validationToken);
      return;
    }

    const body = req.body as { value?: Array<Record<string, unknown>> } | undefined;
    const notifications = Array.isArray(body?.value) ? body.value : [];
    let accepted = 0;
    let rejected = 0;

    for (const item of notifications.slice(0, 100)) {
      const subscriptionId = typeof item.subscriptionId === "string" ? item.subscriptionId : "";
      const clientState = typeof item.clientState === "string" ? item.clientState : "";
      if (!subscriptionId || !clientState) {
        rejected++;
        continue;
      }
      const record = deps.store.getGraphSubscription(subscriptionId);
      if (!record || !safeEqualHex(sha256Hex(clientState), record.clientStateHash)) {
        rejected++;
        continue;
      }
      accepted++;
      broadcastEvent({
        type: "m365.webhook.notification",
        payload: {
          subscriptionId,
          resource: typeof item.resource === "string" ? item.resource : record.resource,
          changeType: typeof item.changeType === "string" ? item.changeType : record.changeType,
          lifecycleEvent: typeof item.lifecycleEvent === "string" ? item.lifecycleEvent : null,
          projectId: record.projectId,
        },
      });
    }

    res.status(202).json({ accepted, rejected });
  });

  app.get("/api/v1/m365/subscriptions", requireEntraAuth, requireOwner, (_req: AuthenticatedRequest, res: Response) => {
    const subscriptions = deps.store.listGraphSubscriptions().map((s) => ({
      subscriptionId: s.subscriptionId,
      resource: s.resource,
      changeType: s.changeType,
      expirationDateTime: s.expirationDateTime,
      hasDeltaLink: Boolean(s.deltaLink),
      projectId: s.projectId,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    }));
    res.json({ subscriptions });
  });

  app.post(
    "/api/v1/m365/subscriptions",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = CreateGraphSubscriptionBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid subscription payload", details: parsed.error.flatten() });
        return;
      }
      const graphToken = await getGraphToken(req, res);
      if (!graphToken) return;
      try {
        const clientState = randomBytes(24).toString("base64url");
        const expirationDateTime = new Date(Date.now() + parsed.data.expirationMinutes * 60_000).toISOString();
        const notificationUrl = `${deps.config.publicBaseUrl.replace(/\/+$/, "")}/api/graph-webhooks`;
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        const created = await graph.createSubscription({
          resource: parsed.data.resource,
          changeType: parsed.data.changeType,
          notificationUrl,
          lifecycleNotificationUrl: parsed.data.expirationMinutes > 60 ? notificationUrl : undefined,
          expirationDateTime,
          clientState,
        });
        deps.store.upsertGraphSubscription({
          subscriptionId: created.id,
          resource: created.resource,
          changeType: created.changeType,
          clientStateHash: sha256Hex(clientState),
          expirationDateTime: created.expirationDateTime,
          projectId: parsed.data.projectId ?? null,
        });
        auditMutation(req, "graph.subscription.create", created.id, parsed.data.projectId ?? null);
        res.status(201).json(created);
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/m365/subscriptions/:subscriptionId/renew",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = RenewGraphSubscriptionBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid renew payload", details: parsed.error.flatten() });
        return;
      }
      const graphToken = await getGraphToken(req, res);
      if (!graphToken) return;
      try {
        const subscriptionId = String(req.params.subscriptionId);
        const expirationDateTime = new Date(Date.now() + parsed.data.expirationMinutes * 60_000).toISOString();
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        const renewed = await graph.renewSubscription(subscriptionId, expirationDateTime);
        deps.store.updateGraphSubscriptionExpiration(subscriptionId, renewed.expirationDateTime);
        auditMutation(req, "graph.subscription.renew", subscriptionId);
        res.json(renewed);
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.delete(
    "/api/v1/m365/subscriptions/:subscriptionId",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const graphToken = await getGraphToken(req, res);
      if (!graphToken) return;
      try {
        const subscriptionId = String(req.params.subscriptionId);
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        await graph.deleteSubscription(subscriptionId);
        deps.store.deleteGraphSubscription(subscriptionId);
        auditMutation(req, "graph.subscription.delete", subscriptionId);
        res.status(204).end();
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.post(
    "/api/v1/m365/subscriptions/:subscriptionId/delta-sync",
    requireEntraAuth,
    requireOwner,
    async (req: AuthenticatedRequest, res: Response) => {
      const subscriptionId = String(req.params.subscriptionId);
      const record = deps.store.getGraphSubscription(subscriptionId);
      if (!record) {
        res.status(404).json({ error: "Graph subscription not found" });
        return;
      }
      const graphToken = await getGraphToken(req, res);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        const target = record.deltaLink ?? `${record.resource.startsWith("/") ? "" : "/"}${record.resource}/delta`;
        const delta = await graph.fetchDelta(target);
        if (delta.deltaLink) {
          deps.store.updateGraphSubscriptionDeltaLink(subscriptionId, delta.deltaLink);
        }
        res.json({
          subscriptionId,
          count: delta.items.length,
          truncated: delta.truncated,
          hasDeltaLink: Boolean(delta.deltaLink),
          items: delta.items,
        });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get("/api/v1/m365/feedback", requireEntraAuth, requireOwner, (req: AuthenticatedRequest, res: Response) => {
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    res.json({
      feedback: deps.store.listBotFeedback(Number.isFinite(limit) ? limit : 50),
    });
  });
}
