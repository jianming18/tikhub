import { createHmac, timingSafeEqual } from "node:crypto";
import {
  socialAccounts as accounts,
  type Db,
  youtubeSubscriptions as subs,
  users,
} from "@tikhub/db";
import {
  ERROR_CODES,
  platformSchema,
  webhookOutcomeSchema,
  youtubeSubscriptionQuerySchema,
  youtubeWebhookModeSchema,
} from "@tikhub/shared";
import { decryptSecret } from "@tikhub/shared/server";
import { and, eq, gt } from "drizzle-orm";
import { queueSync } from "../accounts";
import { authRuntime } from "../auth";
import { readSchedulingPolicy, webDb } from "../database";
import { getWebEnv, getYouTubeWebhookMode } from "../env";
import { ApiFailure, readBoundedBody } from "../http";
import { InvalidWebhookSignature, trackWebhook } from "../webhook-monitor";
import { latestUpdate } from "./atom";
import { eligible, topicFor } from "./subscriptions";

const outcome = webhookOutcomeSchema.enum;
const denied = () =>
  new ApiFailure(ERROR_CODES.FORBIDDEN, "YouTube callback rejected");
const invalid = () =>
  new ApiFailure(ERROR_CODES.VALIDATION_ERROR, "Invalid YouTube notification");
const maxBytes = 128 * 1024;

function current(id: string, origin: string, activeDays: number) {
  return and(
    eq(subs.callbackId, id),
    eq(subs.origin, origin),
    eq(subs.channelId, accounts.platformAccountId),
    eligible(activeDays),
  );
}

export async function verifySubscription(
  db: Db,
  id: string,
  origin: string,
  params: URLSearchParams,
  activeDays: number,
) {
  const query = youtubeSubscriptionQuerySchema.safeParse(
    Object.fromEntries(params),
  );
  if (
    !query.success ||
    Object.keys(query.data).some((key) => params.getAll(key).length !== 1)
  )
    throw invalid();
  const topic = query.data["hub.topic"];
  const channel = topic.split("channel_id=")[1] ?? "";
  if (!channel || topic !== topicFor(channel)) throw denied();
  const now = new Date();
  const lease = Math.min(query.data["hub.lease_seconds"], 432000) * 1000;
  const [verified] = await db
    .update(subs)
    .set({
      pendingUntil: null,
      expiresAt: new Date(now.getTime() + lease),
      nextAttemptAt: new Date(now.getTime() + Math.floor(lease * 0.8)),
    })
    .from(accounts)
    .innerJoin(users, eq(users.id, accounts.userId))
    .where(
      and(
        eq(accounts.id, subs.socialAccountId),
        current(id, origin, activeDays),
        gt(subs.pendingUntil, now),
        eq(subs.channelId, channel),
      ),
    )
    .returning({ channel: subs.channelId });
  if (!verified) throw denied();
  return query.data["hub.challenge"];
}

async function signedBody(request: Request, secret: string) {
  const match = /^(sha1|sha256|sha384|sha512)=([0-9a-f]{40,128})$/i.exec(
    request.headers.get("x-hub-signature") ?? "",
  );
  if (!match) throw new InvalidWebhookSignature("YouTube callback rejected");
  const raw = await readBoundedBody(request, maxBytes, invalid);
  const mac = createHmac(match[1], secret).update(raw).digest();
  if (
    match[2].length !== mac.length * 2 ||
    !timingSafeEqual(mac, Buffer.from(match[2], "hex"))
  )
    throw new InvalidWebhookSignature("YouTube callback rejected");
  return raw;
}

export async function acceptNotification(
  db: Db,
  id: string,
  origin: string,
  request: Request,
  master: string,
  policy: { activeWindowDays: number; syncCooldownHours: number },
  recheck: boolean,
) {
  const condition = current(id, origin, policy.activeWindowDays);
  const [subscription] = await db
    .select({ channel: subs.channelId, secret: subs.secretEncrypted })
    .from(subs)
    .innerJoin(accounts, eq(accounts.id, subs.socialAccountId))
    .innerJoin(users, eq(users.id, accounts.userId))
    .where(and(condition, gt(subs.expiresAt, new Date())));
  if (!subscription) throw denied();
  const raw = await signedBody(
    request,
    decryptSecret(subscription.secret, master),
  );
  let updated: Date | null;
  try {
    updated = latestUpdate(raw, subscription.channel);
  } catch {
    throw invalid();
  }
  if (!updated) return outcome.ignored;
  // A single account sync refreshes the feed. Keep a high-water mark so
  // replayed or older signed deliveries cannot wake a later sync.
  return db.transaction(async (tx) => {
    const now = new Date();
    const [row] = await tx
      .select({ account: accounts, last: subs.lastEntryAt })
      .from(subs)
      .innerJoin(accounts, eq(accounts.id, subs.socialAccountId))
      .innerJoin(users, eq(users.id, accounts.userId))
      .where(and(condition, gt(subs.expiresAt, now)))
      .for("update");
    if (!row) return outcome.ignored;
    if (row.last && row.last >= updated) return outcome.duplicate;
    await tx
      .update(subs)
      .set({ lastEntryAt: updated, lastReceivedAt: now })
      .where(eq(subs.callbackId, id));
    const failureBackoff =
      row.account.lastSyncError &&
      row.account.nextSyncAt &&
      row.account.nextSyncAt > now;
    if (recheck && !failureBackoff)
      await queueSync(tx, row.account, now, policy.syncCooldownHours);
    return outcome.processed;
  });
}

export async function youtubeCallback(request: Request, id: string) {
  const mode = getYouTubeWebhookMode();
  if (mode === youtubeWebhookModeSchema.enum.off) throw denied();
  if (request.method === "GET")
    return verifySubscription(
      webDb(),
      id,
      await authRuntime.siteOrigin(),
      new URL(request.url).searchParams,
      (await readSchedulingPolicy()).activeWindowDays,
    );
  await trackWebhook(platformSchema.enum.youtube, async () =>
    acceptNotification(
      webDb(),
      id,
      await authRuntime.siteOrigin(),
      request,
      getWebEnv().ENCRYPTION_MASTER_KEY,
      await readSchedulingPolicy(),
      mode === youtubeWebhookModeSchema.enum.recheck,
    ),
  );
  return null;
}
