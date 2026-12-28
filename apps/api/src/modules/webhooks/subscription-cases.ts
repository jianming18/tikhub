import { createHmac, randomUUID } from "node:crypto";
import {
  clearUnauthorizedInsights,
  type Db,
  jobs,
  jobType,
  socialAccounts,
  youtubeSubscriptions as subs,
  syncKey,
  users,
  youtubeWebhookMetrics,
} from "@tikhub/db";
import {
  ERROR_CODES,
  platformSchema,
  socialAccountStatusSchema,
  webhookOutcomeSchema,
} from "@tikhub/shared";
import { eq } from "drizzle-orm";
import { expect, vi } from "vitest";
import { LoggerService } from "../../common/logger.service.js";
import { PlatformGateService } from "../../common/platform-gate.service.js";
import { RedisService } from "../../common/redis.service.js";
import { WebhookMonitorService } from "./webhook-monitor.service.js";
import { YouTubeAtomService } from "./youtube-atom.service.js";
import { YouTubeCallbackService } from "./youtube-callback.service.js";
import {
  topicFor,
  YouTubeSubscriptionService,
} from "./youtube-subscription.service.js";

const channel = "UCabcdefghijklmnopqrstuv";
const origin = "https://push.example.test";
const policy = { activeWindowDays: 14, syncCooldownHours: 2 };
const forbidden = { code: ERROR_CODES.FORBIDDEN };

export async function subscriptionCases(db: Db, userId: string) {
  const id = randomUUID();
  const master = "ac".repeat(32);
  const redis = new RedisService(new LoggerService());
  const gate = new PlatformGateService(redis);
  const subscription = new YouTubeSubscriptionService(
    { getDb: () => db } as never,
    { siteOrigin: async () => origin } as never,
    gate,
    new LoggerService(),
  );
  const monitor = new WebhookMonitorService({
    recordWebhook: vi.fn(),
  } as never);
  const callback = new YouTubeCallbackService(
    { getDb: () => db } as never,
    { siteOrigin: async () => origin } as never,
    monitor,
    new YouTubeAtomService(),
  );
  const hub = vi.fn(
    async (_url: string, _options: RequestInit) =>
      new Response(null, { status: 202 }),
  );
  const scan = () => subscription.maintainSubscriptions(db, origin, master, 14);
  const read = async () =>
    (await db.select().from(subs).where(eq(subs.socialAccountId, id)))[0];
  const tasks = () =>
    db
      .select()
      .from(jobs)
      .where(eq(jobs.dedupeKey, syncKey(id)));
  const metrics = () => youtubeWebhookMetrics(db);
  await db.insert(socialAccounts).values({
    id,
    userId,
    platform: platformSchema.enum.youtube,
    platformAccountId: channel,
    username: id,
    displayName: id,
    accessTokenEncrypted: "fixture",
  });
  vi.stubGlobal("fetch", hub);
  try {
    await db
      .update(users)
      .set({ lastActiveAt: new Date(0) })
      .where(eq(users.id, userId));
    await scan();
    expect(hub).not.toHaveBeenCalled();
    await db
      .update(users)
      .set({ lastActiveAt: new Date() })
      .where(eq(users.id, userId));
    await Promise.all([scan(), scan()]);
    expect(hub).toHaveBeenCalledTimes(1);
    const [url, init] = hub.mock.calls[0];
    expect(url).toBe("https://pubsubhubbub.appspot.com/subscribe");
    const form = init.body as URLSearchParams;
    const secret = form.get("hub.secret") ?? "";
    const sub = await read();
    expect(sub.secretEncrypted).toMatch(/^v1:/);
    expect(sub.secretEncrypted).not.toContain(secret);
    expect(form.get("hub.callback")).toBe(
      `${origin}/api/webhooks/youtube/${sub.callbackId}`,
    );
    expect((await metrics()).pending).toBe(1);
    const verify = (topic = topicFor(channel)) =>
      callback.verifySubscription(
        db,
        sub.callbackId,
        origin,
        new URLSearchParams({
          "hub.mode": "subscribe",
          "hub.topic": topic,
          "hub.lease_seconds": "3600",
          "hub.challenge": "challenge",
        }),
        14,
      );
    await expect(
      verify(`https://other.invalid/${channel}`),
    ).rejects.toMatchObject(forbidden);
    expect(await verify()).toBe("challenge");
    await expect(verify()).rejects.toMatchObject(forbidden);
    expect((await metrics()).waiting).toBe(1);
    expect((await read()).nextAttemptAt.getTime() - Date.now()).toBeGreaterThan(
      2800000,
    );
    await db
      .update(subs)
      .set({ nextAttemptAt: new Date(0) })
      .where(eq(subs.socialAccountId, id));
    await scan();
    expect(hub).toHaveBeenCalledTimes(2);
    expect((await read()).callbackId).toBe(sub.callbackId);
    expect(await verify()).toBe("challenge");
    await checkDeliveries(db, id, sub.callbackId, secret, tasks, callback);
    expect((await metrics()).receiving).toBe(1);
    await db
      .update(subs)
      .set({ expiresAt: new Date(0) })
      .where(eq(subs.socialAccountId, id));
    expect((await metrics()).expired).toBe(1);
    await expect(
      callback.acceptNotification(
        db,
        sub.callbackId,
        origin,
        new Request(origin),
        master,
        policy,
        true,
      ),
    ).rejects.toMatchObject(forbidden);
    await db.transaction(async (tx) => {
      const [account] = await tx
        .select()
        .from(socialAccounts)
        .where(eq(socialAccounts.id, id))
        .for("update");
      await clearUnauthorizedInsights(tx, account, null, true);
    });
    expect(await read()).toBeUndefined();
    await scan();
    expect((await read()).callbackId).not.toBe(sub.callbackId);
  } finally {
    vi.unstubAllGlobals();
    await redis.onApplicationShutdown();
    await db.delete(jobs).where(eq(jobs.dedupeKey, syncKey(id)));
    await db.delete(socialAccounts).where(eq(socialAccounts.id, id));
  }
  expect(await read()).toBeUndefined();
}

async function checkDeliveries(
  db: Db,
  id: string,
  callbackId: string,
  secret: string,
  tasks: () => Promise<(typeof jobs.$inferSelect)[]>,
  callback: YouTubeCallbackService,
) {
  const send = (
    day: number,
    trigger = true,
    key = secret,
    source = channel,
  ) => {
    const body = `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015"><entry><yt:channelId>${source}</yt:channelId><yt:videoId>a123456789b</yt:videoId><updated>2025-01-0${day}T01:00:00Z</updated></entry></feed>`;
    const sig = createHmac("sha1", key).update(body).digest("hex");
    return callback.acceptNotification(
      db,
      callbackId,
      origin,
      new Request(origin, {
        method: "POST",
        body,
        headers: { "X-Hub-Signature": `sha1=${sig}` },
      }),
      "ac".repeat(32),
      policy,
      trigger,
    );
  };
  await expect(send(1, true, "wrong")).rejects.toMatchObject(forbidden);
  await expect(
    send(1, true, secret, "UCzzzzzzzzzzzzzzzzzzzzzz"),
  ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_ERROR });
  expect(await send(2, false)).toBe(webhookOutcomeSchema.enum.processed);
  expect(await send(1)).toBe(webhookOutcomeSchema.enum.duplicate);
  expect(await tasks()).toHaveLength(0);
  await Promise.all([send(3), send(3)]);
  await send(4);
  expect(await tasks()).toMatchObject([
    { type: jobType.sync_account, payload: { socialAccountId: id } },
  ]);
  await db.delete(jobs).where(eq(jobs.dedupeKey, syncKey(id)));
  await send(4);
  await db
    .update(socialAccounts)
    .set({ lastSyncedAt: new Date() })
    .where(eq(socialAccounts.id, id));
  await send(5);
  expect(await tasks()).toHaveLength(0);
  await db
    .update(socialAccounts)
    .set({ status: socialAccountStatusSchema.enum.reauth_required })
    .where(eq(socialAccounts.id, id));
  await expect(send(6)).rejects.toMatchObject(forbidden);
  await db
    .update(socialAccounts)
    .set({ status: socialAccountStatusSchema.enum.active })
    .where(eq(socialAccounts.id, id));
}
