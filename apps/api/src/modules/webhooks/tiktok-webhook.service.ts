import { createHmac, timingSafeEqual } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { platformClientFor } from "@tikhub/accounts";
import {
  socialAccounts as accounts,
  type Db,
  tiktokPublishEvents as events,
  jobState,
  jobs,
  jobType,
  nextDelivery,
  publishRecords as records,
} from "@tikhub/db";
import {
  ApiFailure,
  ERROR_CODES,
  platformSchema,
  publishStatusSchema,
  socialAccountStatusSchema,
  tiktokPublishContentSchema,
  tiktokPublishEventSchema,
  tiktokPublishWebhookSchema,
  tiktokWebhookModeSchema,
  tiktokWebhookSchema,
  webhookOutcomeSchema,
} from "@tikhub/shared";
import { readBoundedBody } from "@tikhub/shared/server";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";
import { getApiEnv, getTikTokWebhookMode } from "../../config/env.js";
import { SessionService } from "../auth/session.service.js";
import {
  InvalidWebhookSignature,
  WebhookMonitorService,
} from "./webhook-monitor.service.js";

const outcome = webhookOutcomeSchema.enum;
const platform = platformSchema.enum.tiktok;
const invalid = () =>
  new ApiFailure(ERROR_CODES.VALIDATION_ERROR, "Invalid webhook payload");
const denied = () =>
  new ApiFailure(ERROR_CODES.FORBIDDEN, "Webhook verification failed");
const limit = 64 * 1024;

function decode(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw invalid();
  }
}

type Receipt = {
  openId: string;
  publishId: string;
  event: typeof events.$inferInsert.event;
  occurredAt: Date;
};

export async function recordPublishEvent(
  db: Db,
  receipt: Receipt,
  recheck: boolean,
) {
  return db.transaction(async (tx) => {
    const matches = await tx
      .select({ id: records.id, owner: records.userId })
      .from(records)
      .innerJoin(
        accounts,
        and(
          eq(accounts.id, records.socialAccountId),
          eq(accounts.userId, records.userId),
          eq(accounts.platform, records.platform),
        ),
      )
      .where(
        and(
          eq(records.platform, platform),
          eq(records.status, publishStatusSchema.enum.platform_accepted),
          eq(records.platformPostId, receipt.publishId),
          eq(accounts.platformAccountId, receipt.openId),
          eq(accounts.status, socialAccountStatusSchema.enum.active),
        ),
      )
      .limit(2)
      .for("update", { of: records });
    // A disconnected or ambiguous target must not affect another owner's jobs.
    if (matches.length !== 1) return outcome.ignored;
    const [{ id, owner }] = matches;
    const result = await tx
      .insert(events)
      .values({
        publishRecordId: id,
        event: receipt.event,
        occurredAt: receipt.occurredAt,
      })
      .onConflictDoNothing()
      .returning({ id: events.publishRecordId });
    if (!result.length) return outcome.duplicate;
    if (!recheck) return outcome.processed;
    const previous = await tx
      .select({ event: events.event })
      .from(events)
      .where(and(eq(events.publishRecordId, id), eq(events.pollAdvanced, true)))
      .limit(1);
    if (previous.length) return outcome.processed;
    // At most one wake-up. Never recreate jobs, bypass error backoff or
    // change the publication outcome based on webhook order.
    const now = new Date();
    const advanced = await tx
      .update(jobs)
      .set({ ...nextDelivery(), runAt: now, updatedAt: now })
      .where(
        and(
          eq(jobs.type, jobType.poll_publish_status),
          eq(jobs.status, jobState.queued),
          eq(jobs.dedupeKey, `poll:${id}`),
          gt(jobs.runAt, now),
          isNull(jobs.lastError),
          sql`${jobs.attempts} + 1 < ${jobs.maxAttempts}`,
          sql`${jobs.payload}->>'publishRecordId' = ${id} and ${jobs.payload}->>'userId' = ${owner}`,
        ),
      )
      .returning({ id: jobs.id });
    if (advanced.length)
      await tx
        .update(events)
        .set({ pollAdvanced: true })
        .where(
          and(eq(events.publishRecordId, id), eq(events.event, receipt.event)),
        );
    return outcome.processed;
  });
}

@Injectable()
export class TikTokWebhookService {
  constructor(
    private readonly database: DatabaseService,
    private readonly sessions: SessionService,
    private readonly monitor: WebhookMonitorService,
  ) {}

  receiveTikTokWebhook(request: Request) {
    return this.monitor.trackWebhook(platform, () =>
      this.processTikTokWebhook(request),
    );
  }

  private async processTikTokWebhook(request: Request) {
    const header = request.headers.get("TikTok-Signature") ?? "";
    const parts = /^t=(\d{10}),\s*s=([a-fA-F0-9]{64})$/.exec(header);
    if (!parts)
      throw new InvalidWebhookSignature("Webhook verification failed");
    const [, timestamp, signature] = parts;
    const raw = await readBoundedBody(request, limit, invalid);
    if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300)
      throw new InvalidWebhookSignature("Webhook verification failed");
    const client = await platformClientFor(platform, {
      db: this.database.getDb(),
      master: getApiEnv().ENCRYPTION_MASTER_KEY,
      siteOrigin: () => this.sessions.siteOrigin(),
    });
    // TikTok signs the exact bytes, including whitespace and JSON escape sequences.
    const expected = createHmac("sha256", client.clientSecret)
      .update(`${timestamp}.`)
      .update(raw)
      .digest();
    if (!timingSafeEqual(expected, Buffer.from(signature, "hex")))
      throw new InvalidWebhookSignature("Webhook verification failed");
    const payload = decode(raw.toString("utf8"));
    const envelope = tiktokWebhookSchema.safeParse(payload);
    if (!envelope.success) throw invalid();
    if (envelope.data.client_key !== client.clientId) throw denied();
    if (!tiktokPublishEventSchema.safeParse(envelope.data.event).success)
      return outcome.ignored;
    const parsed = tiktokPublishWebhookSchema.safeParse(payload);
    if (!parsed.success) throw invalid();
    const content = tiktokPublishContentSchema.safeParse(
      decode(parsed.data.content),
    );
    if (!content.success) throw invalid();
    return recordPublishEvent(
      this.database.getDb(),
      {
        openId: parsed.data.user_openid,
        publishId: content.data.publish_id,
        event: parsed.data.event,
        occurredAt: new Date(parsed.data.create_time * 1000),
      },
      getTikTokWebhookMode() === tiktokWebhookModeSchema.enum.recheck,
    );
  }
}
