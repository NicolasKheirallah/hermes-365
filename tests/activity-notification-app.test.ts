import { describe, expect, it } from "vitest";
import { GraphApiError, GraphTokenUnavailableError, MicrosoftGraphClient } from "@hermes365/microsoft-graph";

/**
 * Server-side (application-permission) Teams activity notifications.
 *
 * Microsoft Graph documents POST /users/{userId}/teamwork/sendActivityNotification
 * with Application permissions TeamsActivity.Send.User (least privileged,
 * resource-specific consent) and TeamsActivity.Send (admin consent), returning
 * 204 No Content on success. These tests pin the request shape, auth header,
 * and error mapping with a fake fetch; no live tenant involved.
 */
describe("sendActivityNotificationAsApp (application permission)", () => {
  const baseParams = {
    userId: "user-oid-1",
    topicValue: "Hermes 365 approval needed",
    previewText: "An agent action is waiting for your approval in Hermes 365.",
    webUrl: "https://example.ts.net/app/",
    accessToken: "app-only-token",
  };

  function capturingFetch(status: number, body = "") {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init: init ?? {} });
      return new Response(body || null, { status });
    };
    return { calls, fetchImpl };
  }

  // Constructor token is a delegated user token; the app variant must ignore it.
  function client(fetchImpl: typeof fetch): MicrosoftGraphClient {
    return new MicrosoftGraphClient({ accessToken: "delegated-user-token", fetchImpl });
  }

  it("POSTs the documented shape with the app token (not the delegated constructor token)", async () => {
    const { calls, fetchImpl } = capturingFetch(204);
    await client(fetchImpl).sendActivityNotificationAsApp(baseParams);

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe("https://graph.microsoft.com/v1.0/users/user-oid-1/teamwork/sendActivityNotification");
    expect(call?.init.method).toBe("POST");
    const headers = new Headers(call?.init.headers);
    expect(headers.get("Authorization")).toBe("Bearer app-only-token");
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(JSON.parse(String(call?.init.body))).toEqual({
      topic: { source: "text", value: baseParams.topicValue, webUrl: baseParams.webUrl },
      activityType: "taskCreated",
      previewText: { content: baseParams.previewText },
      templateParameters: [],
    });
  });

  it("resolves on the documented 204 No Content success response", async () => {
    const { fetchImpl } = capturingFetch(204);
    await expect(client(fetchImpl).sendActivityNotificationAsApp(baseParams)).resolves.toBeUndefined();
  });

  it("honours an explicit activityType override and URL-encodes the userId", async () => {
    const { calls, fetchImpl } = capturingFetch(204);
    await client(fetchImpl).sendActivityNotificationAsApp({
      ...baseParams,
      userId: "user@example.com",
      activityType: "approvalRequired",
    });
    expect(calls[0]?.url).toContain("/users/user%40example.com/teamwork/sendActivityNotification");
    expect(JSON.parse(String(calls[0]?.init.body)).activityType).toBe("approvalRequired");
  });

  it("rejects an empty app token before any network call", async () => {
    const { calls, fetchImpl } = capturingFetch(204);
    await expect(
      client(fetchImpl).sendActivityNotificationAsApp({ ...baseParams, accessToken: "  " }),
    ).rejects.toBeInstanceOf(GraphTokenUnavailableError);
    expect(calls).toHaveLength(0);
  });

  it("maps 401 to GraphApiError naming the consent requirement", async () => {
    const { fetchImpl } = capturingFetch(401, '{"error":{"code":"InvalidAuthenticationToken"}}');
    const err = await client(fetchImpl)
      .sendActivityNotificationAsApp(baseParams)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GraphApiError);
    expect((err as GraphApiError).statusCode).toBe(401);
    expect((err as GraphApiError).message).toContain("TeamsActivity.Send.User");
  });

  it("maps 403 (missing app consent) to GraphApiError with the permission guidance", async () => {
    const { fetchImpl } = capturingFetch(403, '{"error":{"code":"Forbidden"}}');
    const err = await client(fetchImpl)
      .sendActivityNotificationAsApp(baseParams)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GraphApiError);
    expect((err as GraphApiError).statusCode).toBe(403);
    expect((err as GraphApiError).body).toContain("Forbidden");
  });

  it("maps other failures (429 throttling) to GraphApiError preserving status and body", async () => {
    const { fetchImpl } = capturingFetch(429, "Too Many Requests");
    const err = await client(fetchImpl)
      .sendActivityNotificationAsApp(baseParams)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GraphApiError);
    expect((err as GraphApiError).statusCode).toBe(429);
    expect((err as GraphApiError).body).toContain("Too Many Requests");
  });

  it("delegated sendTeamsActivityNotification also tolerates the 204 success response", async () => {
    const { fetchImpl } = capturingFetch(204);
    await expect(
      client(fetchImpl).sendTeamsActivityNotification({
        userId: "user-oid-1",
        topicValue: "t",
        previewText: "p",
        webUrl: "https://example.ts.net/app/",
      }),
    ).resolves.toBeUndefined();
  });
});
