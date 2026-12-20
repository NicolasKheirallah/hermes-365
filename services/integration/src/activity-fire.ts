import { MicrosoftGraphClient } from "@hermes365/microsoft-graph";

export type ActivityFireLog = (
  level: "info" | "warn" | "error",
  event: string,
  fields?: Record<string, unknown>,
) => void;

export interface ActivityFireDeps {
  botAppId: string;
  botAppPassword: string;
  botTenantId: string;
  /**
   * Recipient user OIDs: a static list, or a resolver evaluated once per
   * fire (production wires env ∪ store owner principals so owners added via
   * the Principals UI are pinged without a restart; retries reuse the failed
   * subset of the set resolved at fire time).
   */
  recipientOids: string[] | (() => string[]);
  publicBaseUrl: string;
  fetchImpl?: typeof fetch;
  log?: ActivityFireLog;
}

/**
 * Server-side Teams activity-feed ping on approval.created.
 *
 * Fires with an application-permission Graph token (client_credentials,
 * scope https://graph.microsoft.com/.default; requires TeamsActivity.Send.User
 * resource-specific consent or admin-consented TeamsActivity.Send on the app
 * registration, plus the manifest activityTypes declaration). Failures are
 * logged and swallowed, since the in-app approval queue remains authoritative.
 * De-duped per approval id for the process lifetime (bounded FIFO set).
 */
export class ActivityFire {
  private readonly fetchImpl: typeof fetch;
  private cachedToken: { token: string; expiresAtMs: number } | null = null;
  private readonly firedIds = new Set<string>();
  private readonly resolveRecipients: () => string[];
  private readonly staticRecipientCount: number;
  /** Pending delayed retries for approvals whose fire delivered to nobody yet. */
  private readonly retryTimers = new Map<
    string,
    { attempts: number; timer: ReturnType<typeof setTimeout> | undefined; failedIds: string[] }
  >();

  constructor(private readonly deps: ActivityFireDeps) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
    const dedupe = (list: string[]) => [...new Set(list.map((o) => o.trim()).filter(Boolean))];
    const recipientSource = deps.recipientOids;
    if (typeof recipientSource === "function") {
      this.resolveRecipients = () => dedupe(recipientSource());
      this.staticRecipientCount = -1; // resolver: emptiness decided per fire
    } else {
      const fixed = dedupe(recipientSource);
      this.resolveRecipients = () => [...fixed];
      this.staticRecipientCount = fixed.length;
    }
    if (!this.enabled) {
      // One-line diagnosis instead of silent no-op pings: name the missing
      // pieces (never their values).
      const missing = [
        !deps.botAppId.trim() && "botAppId",
        !deps.botAppPassword.trim() && "botAppPassword",
        !deps.botTenantId.trim() && "botTenantId",
        this.staticRecipientCount === 0 && "recipientOids",
      ].filter(Boolean);
      deps.log?.("warn", "teams.activity_fire_disabled", { missing });
    }
  }

  get enabled(): boolean {
    return (
      Boolean(this.deps.botAppId.trim()) &&
      Boolean(this.deps.botAppPassword.trim()) &&
      Boolean(this.deps.botTenantId.trim()) &&
      this.staticRecipientCount !== 0
    );
  }

  private async getGraphAppToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.cachedToken.expiresAtMs - 60_000) {
      return this.cachedToken.token;
    }
    const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(this.deps.botTenantId)}/oauth2/v2.0/token`;
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: this.deps.botAppId,
      client_secret: this.deps.botAppPassword,
      scope: "https://graph.microsoft.com/.default",
    });
    const res = await this.fetchImpl(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Graph app token acquisition failed (${res.status}): ${errText.slice(0, 200)}`);
    }
    const data = (await res.json()) as { access_token: string; expires_in?: number };
    const ttlSec = Number(data.expires_in ?? 3599);
    this.cachedToken = {
      token: data.access_token,
      expiresAtMs: Date.now() + ttlSec * 1000,
    };
    return data.access_token;
  }

  /**
   * Schedules ONE delayed re-fire for the recipients that have not been
   * delivered to yet. approval.created is emitted once per creation, so
   * without this a token blip would silently drop the ping forever.
   * Bounded: 3 retries at 30s / 2m / 10m; attempts and the failed-recipient
   * set survive across re-fires via retryTimers state. Partial delivery
   * retries only the failed recipients, never re-pinging who succeeded.
   */
  private scheduleRetry(id: string, profileSlug: unknown, failedIds: string[]): void {
    const attempts = (this.retryTimers.get(id)?.attempts ?? 0) + 1;
    if (attempts > 3) {
      this.retryTimers.delete(id);
      this.deps.log?.("warn", "teams.activity_fire_retry_exhausted", { approvalId: id, attempts: attempts - 1 });
      return;
    }
    const delayMs = [30_000, 120_000, 600_000][attempts - 1] ?? 600_000;
    const existing = this.retryTimers.get(id);
    if (existing?.timer) clearTimeout(existing.timer);
    const timer = setTimeout(() => {
      const state = this.retryTimers.get(id);
      if (state) state.timer = undefined;
      void this.retryAttempt(id, profileSlug);
    }, delayMs);
    timer.unref?.();
    this.retryTimers.set(id, { attempts, timer, failedIds });
    this.deps.log?.("warn", "teams.activity_fire_retry_scheduled", {
      approvalId: id,
      attempt: attempts,
      delayMs,
      failedRecipients: failedIds.length,
    });
  }

  private clearRetry(id: string): void {
    const existing = this.retryTimers.get(id);
    if (existing?.timer) clearTimeout(existing.timer);
    this.retryTimers.delete(id);
  }

  private markFired(id: string): void {
    this.firedIds.add(id);
    if (this.firedIds.size > 500) {
      const oldest = this.firedIds.values().next().value;
      if (oldest && oldest !== id) this.firedIds.delete(oldest);
    }
  }

  /** One send pass over `targets`. Throws only on token acquisition failure. */
  private async attemptFire(targets: string[]): Promise<{ sent: number; failedIds: string[]; firstError?: string }> {
    const token = await this.getGraphAppToken();
    const graph = new MicrosoftGraphClient({ accessToken: token, fetchImpl: this.fetchImpl });
    const webUrl = `${this.deps.publicBaseUrl.replace(/\/+$/, "")}/app/`;
    let sent = 0;
    const failedIds: string[] = [];
    let firstError: string | undefined;
    for (const userId of targets) {
      try {
        await graph.sendActivityNotificationAsApp({
          userId,
          topicValue: "Hermes 365 approval needed",
          previewText: "An agent action is waiting for your approval in Hermes 365.",
          webUrl,
          accessToken: token,
        });
        sent += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        failedIds.push(userId);
        firstError ??= message;
        // A 401 mid-loop means the cached app token died early; drop it so
        // the next attempt re-acquires instead of failing every recipient.
        if (/\b401\b/.test(message)) this.cachedToken = null;
      }
    }
    return { sent, failedIds, firstError };
  }

  /** Delayed retry pass over only the recipients that failed last time. */
  private async retryAttempt(id: string, profileSlug: unknown): Promise<void> {
    const targets = this.retryTimers.get(id)?.failedIds ?? [];
    if (targets.length === 0) return;
    try {
      const { sent, failedIds, firstError } = await this.attemptFire(targets);
      if (failedIds.length === 0) {
        this.clearRetry(id);
        this.markFired(id);
        this.deps.log?.("info", "teams.activity_fire_sent", {
          approvalId: id,
          profileSlug: typeof profileSlug === "string" ? profileSlug : undefined,
          recipients: sent,
          failedRecipients: 0,
          retry: true,
        });
        return;
      }
      this.deps.log?.("warn", "teams.activity_fire_failed", {
        approvalId: id,
        failedRecipients: failedIds.length,
        error: firstError,
        retry: true,
      });
      this.scheduleRetry(id, profileSlug, failedIds);
    } catch (err) {
      this.deps.log?.("warn", "teams.activity_fire_failed", {
        approvalId: id,
        error: err instanceof Error ? err.message : String(err),
        retry: true,
      });
      this.scheduleRetry(id, profileSlug, targets);
    }
  }

  /** Fire-and-forget safe: never throws. De-duped per approval id. */
  async fireApprovalCreated(approvalId: unknown, profileSlug?: unknown): Promise<void> {
    if (!this.enabled) return;
    if (typeof approvalId !== "string" || !approvalId.trim()) return;
    const id = approvalId.trim();
    if (this.firedIds.has(id)) return;
    // A duplicate broadcast while a retry is pending coalesces into the
    // scheduled retry instead of firing a second immediate attempt.
    if (this.retryTimers.has(id)) return;
    const recipients = this.resolveRecipients();
    if (recipients.length === 0) return;
    // Mark fired only AFTER a successful send (markFired below): marking
    // up-front permanently dropped the ping on token-endpoint blips.
    try {
      const { sent, failedIds, firstError } = await this.attemptFire(recipients);
      if (sent > 0) {
        this.markFired(id);
        this.deps.log?.("info", "teams.activity_fire_sent", {
          approvalId: id,
          profileSlug: typeof profileSlug === "string" ? profileSlug : undefined,
          recipients: sent,
          failedRecipients: failedIds.length,
        });
      }
      if (failedIds.length > 0) {
        this.deps.log?.("warn", "teams.activity_fire_failed", {
          approvalId: id,
          failedRecipients: failedIds.length,
          error: firstError,
        });
        this.scheduleRetry(id, profileSlug, failedIds);
      }
    } catch (err) {
      this.deps.log?.("warn", "teams.activity_fire_failed", {
        approvalId: id,
        error: err instanceof Error ? err.message : String(err),
      });
      this.scheduleRetry(id, profileSlug, recipients);
    }
  }

  /**
   * Fires a typed Teams Activity Feed notification for any of the 6 manifest activityTypes
   * (`approvalRequired`, `runCompleted`, `runFailed`, `blockerEscalated`, `discussionDecision`, `taskCreated`).
   * When `deferIfBusy` is true, checks recipient Teams presence and skips recipients currently
   * in `DoNotDisturb`, `Busy`, or `Presenting` states (urgent approvals/blockers never defer).
   */
  async fireTypedActivity(params: {
    dedupeId: string;
    activityType:
      | "taskCreated"
      | "approvalRequired"
      | "runCompleted"
      | "runFailed"
      | "blockerEscalated"
      | "discussionDecision";
    topicValue: string;
    previewText: string;
    webPath?: string;
    templateParameters?: Array<{ name: string; value: string }>;
    deferIfBusy?: boolean;
  }): Promise<{ sent: number; deferred: number }> {
    if (!this.enabled) return { sent: 0, deferred: 0 };
    const id = `${params.activityType}:${params.dedupeId.trim()}`;
    if (!params.dedupeId.trim() || this.firedIds.has(id)) return { sent: 0, deferred: 0 };
    const recipients = this.resolveRecipients();
    if (recipients.length === 0) return { sent: 0, deferred: 0 };

    try {
      const token = await this.getGraphAppToken();
      const graph = new MicrosoftGraphClient({ accessToken: token, fetchImpl: this.fetchImpl });
      let activeRecipients = recipients;
      let deferred = 0;

      if (
        params.deferIfBusy &&
        params.activityType !== "approvalRequired" &&
        params.activityType !== "blockerEscalated"
      ) {
        try {
          const presences = await graph.getPresencesByUserId(recipients);
          const busySet = new Set(
            presences
              .filter(
                (p) => p.availability === "DoNotDisturb" || p.activity === "InAMeeting" || p.activity === "Presenting",
              )
              .map((p) => p.id),
          );
          activeRecipients = recipients.filter((oid) => !busySet.has(oid));
          deferred = recipients.length - activeRecipients.length;
        } catch {
          // Presence.Read.All not consented: fall back to immediate delivery.
        }
      }

      const webUrl = `${this.deps.publicBaseUrl.replace(/\/+$/, "")}${params.webPath ?? "/app/"}`;
      let sent = 0;
      for (const userId of activeRecipients) {
        try {
          await graph.sendActivityNotificationAsApp({
            userId,
            topicValue: params.topicValue,
            previewText: params.previewText,
            webUrl,
            accessToken: token,
            activityType: params.activityType,
            templateParameters: params.templateParameters,
          });
          sent += 1;
        } catch {
          // Per-recipient isolation
        }
      }
      if (sent > 0) this.markFired(id);
      return { sent, deferred };
    } catch {
      return { sent: 0, deferred: 0 };
    }
  }
}
