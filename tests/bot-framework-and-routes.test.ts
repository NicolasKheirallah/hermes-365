import { describe, expect, it } from "vitest";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { AuthenticationError } from "@hermes365/auth";
import {
  assertBotServiceUrlClaimMatches,
  BotFrameworkJwtVerifier,
  BotFrameworkProactiveSender,
} from "@hermes365/teams-adapter";

describe("Bot Framework JWT Verifier & Proactive Sender", () => {
  it("verifies valid RS256 Bot Framework JWTs and rejects wrong audience/issuer", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "bf-key-1";
    const botAppId = "bot-app-id-123";

    const verifier = new BotFrameworkJwtVerifier({
      botAppId,
      jwksResolver: createLocalJWKSet({ keys: [jwk] }),
    });

    const valid = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "bf-key-1" })
      .setIssuer("https://api.botframework.com")
      .setAudience(botAppId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    await expect(verifier.verifyAuthorizationHeader(`Bearer ${valid}`)).resolves.toEqual({
      serviceUrlClaim: null,
    });

    const wrongAud = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "bf-key-1" })
      .setIssuer("https://api.botframework.com")
      .setAudience("other-bot")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    await expect(verifier.verifyAuthorizationHeader(`Bearer ${wrongAud}`)).rejects.toThrow(AuthenticationError);

    // Wrong issuer (title claim, audit TEST-4): correctly signed, wrong iss.
    const wrongIssuer = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "bf-key-1" })
      .setIssuer("https://evil.example.com")
      .setAudience(botAppId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    await expect(verifier.verifyAuthorizationHeader(`Bearer ${wrongIssuer}`)).rejects.toThrow(AuthenticationError);

    // Expired token (audit TEST-4).
    const expired = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "bf-key-1" })
      .setIssuer("https://api.botframework.com")
      .setAudience(botAppId)
      .setIssuedAt(new Date(Date.now() - 600_000))
      .setExpirationTime(new Date(Date.now() - 300_000))
      .sign(privateKey);

    await expect(verifier.verifyAuthorizationHeader(`Bearer ${expired}`)).rejects.toThrow(AuthenticationError);

    // serviceUrl claim is surfaced for activity binding (audit SEC-8).
    const withServiceUrl = await new SignJWT({ serviceUrl: "https://smba.trafficmanager.net/emea/" })
      .setProtectedHeader({ alg: "RS256", kid: "bf-key-1" })
      .setIssuer("https://api.botframework.com")
      .setAudience(botAppId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    await expect(verifier.verifyAuthorizationHeader(`Bearer ${withServiceUrl}`)).resolves.toEqual({
      serviceUrlClaim: "https://smba.trafficmanager.net/emea/",
    });
  });

  it("acquires Bot OAuth token, caches it, posts Adaptive Card, and blocks untrusted serviceUrl", async () => {
    let tokenCalls = 0;
    const postedUrls: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/oauth2/v2.0/token")) {
        tokenCalls += 1;
        return new Response(JSON.stringify({ access_token: "bot-oauth-token", expires_in: 3600 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      postedUrls.push(url);
      return new Response(JSON.stringify({ id: "activity-1" }), { status: 200 });
    };

    const sender = new BotFrameworkProactiveSender({
      botAppId: "bot-id",
      botAppPassword: "secret",
      botTenantId: "tenant-id",
      fetchImpl: mockFetch,
    });

    await sender.send({
      conversationId: "conv-1",
      serviceUrl: "https://smba.trafficmanager.net/emea/",
      text: "Hello from Hermes 365",
    });
    await sender.send({
      conversationId: "conv-1",
      serviceUrl: "https://smba.trafficmanager.net/emea/",
      text: "Second message uses cached token",
    });

    expect(tokenCalls).toBe(1);
    expect(postedUrls).toHaveLength(2);
    expect(postedUrls[0]).toBe("https://smba.trafficmanager.net/emea/v3/conversations/conv-1/activities");

    await expect(
      sender.send({
        conversationId: "conv-1",
        serviceUrl: "https://evil.example.com/",
        text: "Should be rejected",
      }),
    ).rejects.toThrow(/untrusted serviceUrl/);
  });

  it("binds JWT serviceUrl claim to the activity serviceUrl (SEC-8)", () => {
    const claim = "https://smba.trafficmanager.net/emea/";
    expect(() => assertBotServiceUrlClaimMatches(claim, "https://smba.trafficmanager.net/emea")).not.toThrow();
    expect(() => assertBotServiceUrlClaimMatches(claim, "https://smba.trafficmanager.net/amer")).toThrow(
      AuthenticationError,
    );
    expect(() => assertBotServiceUrlClaimMatches(claim, "")).toThrow(AuthenticationError);
    // Absent claim: accepted (documented residual; live token shapes unverified).
    expect(() => assertBotServiceUrlClaimMatches(null, "https://smba.trafficmanager.net/emea/")).not.toThrow();
  });
});
