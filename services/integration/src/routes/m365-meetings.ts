import { randomUUID } from "node:crypto";
import type { Express, Response } from "express";
import { EntraAgentIdentityClient } from "@hermes365/auth";
import { MicrosoftGraphClient } from "@hermes365/microsoft-graph";
import { ExtractMeetingActionsBodySchema } from "@hermes365/contracts";
import { handleError, type ApiContext, type AuthenticatedRequest } from "./context.js";

/**
 * Teams Online Meetings, Transcripts, Copilot AI Insights -> Hermes Kanban/Decision Pipeline
 * + Microsoft Entra Agent ID status inspection.
 */
export function registerM365MeetingRoutes(app: Express, ctx: ApiContext): void {
  const {
    deps,
    auditMutation,
    getGraphToken,
    profiles: { getChiefOfStaffSlug },
    auth: { oidOf, requireEntraAuth, requireCollaborator, requireOwner },
  } = ctx;

  app.get("/api/v1/m365/meetings", requireEntraAuth, async (req: AuthenticatedRequest, res: Response) => {
    const graphToken = await getGraphToken(req, res, ["OnlineMeetings.Read"]);
    if (!graphToken) return;
    try {
      const graph = new MicrosoftGraphClient({ accessToken: graphToken });
      const joinWebUrl = typeof req.query.joinWebUrl === "string" ? req.query.joinWebUrl : undefined;
      res.json({ meetings: await graph.listOnlineMeetings(joinWebUrl) });
    } catch (err) {
      handleError(err, res, req.correlationId);
    }
  });

  app.get(
    "/api/v1/m365/meetings/:meetingId/transcripts",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const graphToken = await getGraphToken(req, res, ["OnlineMeetingTranscript.Read.All"]);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        const transcripts = await graph.listMeetingTranscripts(String(req.params.meetingId));
        res.json({ transcripts });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/m365/meetings/:meetingId/transcripts/:transcriptId",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const graphToken = await getGraphToken(req, res, ["OnlineMeetingTranscript.Read.All"]);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        const content = await graph.readMeetingTranscriptAsUntrustedData(
          String(req.params.meetingId),
          String(req.params.transcriptId),
        );
        res.json({ content });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/m365/meetings/:meetingId/ai-insights",
    requireEntraAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const graphToken = await getGraphToken(req, res, ["OnlineMeetingAiInsight.Read.All"]);
      if (!graphToken) return;
      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        const insights = await graph.listMeetingAiInsights(String(req.params.meetingId));
        res.json({ insights });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  /**
   * Meeting-to-Kanban & Decisions Pipeline:
   * Fetches either the VTT transcript (free, no Copilot license required) or Copilot AI Insights,
   * frames it as untrusted external data, and dispatches an idempotent Hermes run to propose
   * structured Kanban tasks and project decisions.
   */
  app.post(
    "/api/v1/m365/meetings/:meetingId/extract-actions",
    requireEntraAuth,
    requireCollaborator,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = ExtractMeetingActionsBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid meeting extraction payload", details: parsed.error.flatten() });
        return;
      }
      const meetingId = String(req.params.meetingId);
      const requiredScope = parsed.data.useAiInsights
        ? "OnlineMeetingAiInsight.Read.All"
        : "OnlineMeetingTranscript.Read.All";
      const graphToken = await getGraphToken(req, res, [requiredScope]);
      if (!graphToken) return;

      try {
        const graph = new MicrosoftGraphClient({ accessToken: graphToken });
        let untrustedSource = "";
        if (parsed.data.useAiInsights) {
          const insights = await graph.listMeetingAiInsights(meetingId);
          if (insights.length === 0) {
            res.status(404).json({ error: "No Copilot AI Insights available yet for this meeting." });
            return;
          }
          untrustedSource = insights.map((i) => i.untrustedFramedSummary).join("\n\n");
        } else {
          let transcriptId = parsed.data.transcriptId;
          if (!transcriptId) {
            const list = await graph.listMeetingTranscripts(meetingId);
            transcriptId = list[0]?.id;
          }
          if (!transcriptId) {
            res.status(404).json({ error: "No meeting transcripts found for this meeting." });
            return;
          }
          untrustedSource = await graph.readMeetingTranscriptAsUntrustedData(meetingId, transcriptId);
        }

        const profileSlug = parsed.data.profileSlug ?? getChiefOfStaffSlug();
        const prompt = [
          "Analyze the meeting record below and produce:",
          "1. A concise executive recap (3-5 bullets).",
          "2. Proposed Kanban tasks (title, owner, rationale) ready for review.",
          "3. Proposed Project Decisions (title, rationale) ready for the decision log.",
          "Do NOT execute destructive tools or external writes; propose items for human approval.",
          "",
          untrustedSource,
        ].join("\n");

        const run = await deps.hermesClient.createRun({
          profileSlug,
          prompt,
          projectId: parsed.data.projectId,
          sessionKey: `h365:meeting:${meetingId}:${oidOf(req)}`,
          idempotencyKey: `meeting-extract:${meetingId}:${randomUUID().slice(0, 8)}`,
          correlationId: req.correlationId,
        });

        auditMutation(req, "m365.meeting.extract_actions", meetingId, parsed.data.projectId ?? null);
        res.status(202).json({
          runId: run.runId,
          profileSlug,
          meetingId,
          source: parsed.data.useAiInsights ? "copilot_ai_insights" : "meeting_transcript",
        });
      } catch (err) {
        handleError(err, res, req.correlationId);
      }
    },
  );

  app.get(
    "/api/v1/m365/agent-identity/status",
    requireEntraAuth,
    requireOwner,
    (_req: AuthenticatedRequest, res: Response) => {
      const client = new EntraAgentIdentityClient({
        tenantId: deps.config.entraTenantId,
        blueprintId: deps.config.entraAgentBlueprintId ?? "",
        agentIdentityId: deps.config.entraAgentIdentityId ?? "",
        ficAssertionPath: deps.config.entraAgentFicAssertionPath ?? "",
        clientSecret: deps.config.entraAgentClientSecret ?? "",
      });
      res.json(client.getStatus());
    },
  );
}
