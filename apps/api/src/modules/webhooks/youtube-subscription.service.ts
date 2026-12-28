import { randomBytes, randomUUID } from "node:crypto";
import {
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from "@nestjs/common";
import {
  socialAccounts as accounts,
  type Db,
  readSchedulingPolicy,
  youtubeSubscriptions as subs,
  users,
} from "@tikhub/db";
import {
  platformSchema,
  socialAccountStatusSchema,
  userStatusSchema,
  youtubeWebhookModeSchema,
} from "@tikhub/shared";
import { decryptSecret, encryptSecret } from "@tikhub/shared/server";
import { and, eq, isNull, lte, ne, or, sql } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";
import { LoggerService } from "../../common/logger.service.js";
import { PlatformGateService } from "../../common/platform-gate.service.js";
import {
  backgroundJobsDisabled,
  getApiEnv,
  getYouTubeWebhookMode,
} from "../../config/env.js";
import { SessionService } from "../auth/session.service.js";

export const topicFor = (channel: string) =>
  `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${encodeURIComponent(channel)}`;

export function eligible(activeWindowDays: number) {
  return and(
    eq(accounts.platform, platformSchema.enum.youtube),
    eq(accounts.status, socialAccountStatusSchema.enum.active),
    eq(accounts.paused, false),
    eq(users.status, userStatusSchema.enum.active),
    sql`${users.lastActiveAt} >= now()-make_interval(days => ${activeWindowDays})`,
  );
}

// Persist the pending intent before calling the hub. Its verification GET can
// arrive before the subscription POST returns, including during renewal.
async function reserve(
  db: Db,
  origin: string,
  master: string,
  activeDays: number,
) {
  const now = new Date();
  const due = or(
    isNull(subs.socialAccountId),
    lte(subs.nextAttemptAt, now),
    ne(subs.origin, origin),
    ne(subs.channelId, accounts.platformAccountId),
  );
  return db.transaction(async (tx) => {
    const candidates = await tx
      .select({
        id: accounts.id,
        channel: accounts.platformAccountId,
        subscription: subs,
      })
      .from(accounts)
      .innerJoin(users, eq(users.id, accounts.userId))
      .leftJoin(subs, eq(subs.socialAccountId, accounts.id))
      .where(
        and(
          eligible(activeDays),
          due,
          sql`${accounts.platformAccountId} ~ '^UC[A-Za-z0-9_-]{22}$'`,
        ),
      )
      .orderBy(sql`${subs.nextAttemptAt} asc nulls last`, accounts.id)
      .limit(20)
      .for("update", { of: accounts, skipLocked: true });
    const requests = [];
    for (const { id, channel, subscription } of candidates) {
      const renewal =
        subscription?.origin === origin && subscription.channelId === channel;
      const pendingUntil = new Date(now.getTime() + 10 * 60000);
      const lease = { pendingUntil, nextAttemptAt: pendingUntil };
      const identity = renewal
        ? {
            callbackId: subscription.callbackId,
            secretEncrypted: subscription.secretEncrypted,
          }
        : {
            callbackId: randomUUID(),
            secretEncrypted: encryptSecret(
              randomBytes(32).toString("hex"),
              master,
            ),
          };
      const values = {
        ...lease,
        ...identity,
        socialAccountId: id,
        channelId: channel,
        origin,
      };
      const [row] = subscription
        ? await tx
            .update(subs)
            .set(
              renewal
                ? lease
                : {
                    ...values,
                    expiresAt: null,
                    lastEntryAt: null,
                    lastReceivedAt: null,
                  },
            )
            .where(
              and(
                eq(subs.callbackId, subscription.callbackId),
                eq(subs.nextAttemptAt, subscription.nextAttemptAt),
              ),
            )
            .returning()
        : await tx
            .insert(subs)
            .values(values)
            .onConflictDoNothing()
            .returning();
      if (row) requests.push(row);
    }
    return requests;
  });
}

@Injectable()
export class YouTubeSubscriptionService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private timer?: NodeJS.Timeout;
  private started = false;
  private stopped = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly sessions: SessionService,
    private readonly gate: PlatformGateService,
    private readonly logger: LoggerService,
  ) {}

  onApplicationBootstrap() {
    if (backgroundJobsDisabled()) return;
    const env = getApiEnv();
    if (env.API_DISABLE_BACKGROUND_JOBS === "true" || env.NODE_ENV === "test")
      return;
    if (getYouTubeWebhookMode() === youtubeWebhookModeSchema.enum.off) return;
    if (this.started) return;
    this.started = true;
    this.timer = setTimeout(() => void this.tick(), 2000).unref();
  }

  private async tick() {
    try {
      const db = this.database.getDb();
      const { activeWindowDays } = await readSchedulingPolicy(db);
      await this.maintainSubscriptions(
        db,
        await this.sessions.siteOrigin(),
        getApiEnv().ENCRYPTION_MASTER_KEY,
        activeWindowDays,
      );
    } catch {
      this.logger.warn({}, "YouTube subscription scan failed");
    } finally {
      if (!this.stopped)
        this.timer = setTimeout(() => void this.tick(), 60_000).unref();
    }
  }

  private async subscribe(row: typeof subs.$inferSelect, master: string) {
    await this.gate.forPlatform(platformSchema.enum.youtube)("hub_subscribe");
    const response = await fetch("https://pubsubhubbub.appspot.com/subscribe", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      body: new URLSearchParams({
        "hub.mode": "subscribe",
        "hub.topic": topicFor(row.channelId),
        "hub.callback": new URL(
          `/api/webhooks/youtube/${row.callbackId}`,
          row.origin,
        ).href,
        "hub.verify": "async",
        "hub.lease_seconds": "432000",
        "hub.secret": decryptSecret(row.secretEncrypted, master),
      }),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error("Hub rejected subscription");
  }

  async maintainSubscriptions(
    db: Db,
    origin: string,
    master: string,
    activeDays: number,
  ) {
    if (new URL(origin).protocol !== "https:") return;
    const rows = await reserve(db, origin, master, activeDays);
    for (let i = 0; i < rows.length; i += 4) {
      await Promise.all(
        rows
          .slice(i, i + 4)
          .map((row) =>
            this.subscribe(row, master).catch(() =>
              this.logger.warn({}, "YouTube subscription request failed"),
            ),
          ),
      );
    }
  }

  onApplicationShutdown() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }
}
