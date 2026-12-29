import { createHmac, randomUUID } from "node:crypto";
import {
  type Db,
  tiktokPublishEvents as events,
  jobState,
  jobs,
  jobType,
  publishRecords,
  socialAccounts,
  systemSettings,
} from "@tikhub/db";
import {
  ERROR_CODES,
  platformSchema,
  publishStatusSchema,
  socialAccountStatusSchema,
  tiktokPublishEventSchema,
  tiktokWebhookModeSchema,
  utcDay,
} from "@tikhub/shared";
import { encryptJson } from "@tikhub/shared/server";
import { eq } from "drizzle-orm";
import { expect } from "vitest";
import { getTikTokWebhookMode } from "../../config/env.js";
import { recordPublishEvent } from "./tiktok-webhook.service.js";

async function expectError(
  response: Response,
  status: number,
  code: string,
  message: string,
) {
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  expect(body).toEqual({ ok: false, error: { code, message } });
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  return body;
}

export async function webhookCases(
  db: Db,
  origin: string,
  master: string,
  userId: string,
  account: string,
  file: string,
) {
  const id = randomUUID();
  const secret = randomUUID();
  const scheduledAt = new Date();
  const future = new Date(Date.now() + 120000);
  const status = publishStatusSchema.enum.platform_accepted;
  const [complete, failed, available] = tiktokPublishEventSchema.options;
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    client_key: "fixture",
    event: complete,
    create_time: now,
    user_openid: account,
    content: JSON.stringify({ publish_id: id, reason: "not retained" }),
  };
  const body = JSON.stringify(payload, null, 2);
  function send(raw = body, time = now, signed = raw) {
    const mac = createHmac("sha256", secret)
      .update(`${time}.${signed}`)
      .digest("hex");
    return fetch(new URL("/api/webhooks/tiktok", origin), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "TikTok-Signature": `t=${time},s=${mac}`,
      },
      body: raw,
    });
  }
  const receipts = () =>
    db.select().from(events).where(eq(events.publishRecordId, id));
  const poll = async () =>
    (await db.select().from(jobs).where(eq(jobs.id, id)))[0];
  await db.insert(systemSettings).values({
    key: "platform_tiktok",
    valueJson: { clientId: payload.client_key },
    secretsEncrypted: encryptJson({ clientSecret: secret }, master),
  });
  try {
    await db.insert(publishRecords).values({
      id,
      userId,
      mediaFileId: file,
      socialAccountId: account,
      platform: platformSchema.enum.tiktok,
      scheduledAt,
      quotaDate: utcDay(scheduledAt),
      status,
      platformPostId: id,
    });
    await db.insert(jobs).values({
      id,
      type: jobType.poll_publish_status,
      payload: { userId, publishRecordId: id },
      dedupeKey: `poll:${id}`,
      runAt: future,
      maxAttempts: 30,
    });
    for (const response of [
      await send(body, now - 600),
      await send(body, now + 600),
      await send(body, now, `${body.trim()} `),
      await send(JSON.stringify({ ...payload, client_key: "other" })),
    ]) {
      const failure = await expectError(
        response,
        403,
        ERROR_CODES.FORBIDDEN,
        "Webhook verification failed",
      );
      expect(JSON.stringify(failure)).not.toContain(secret);
    }
    await expectError(
      await send("x".repeat(65537)),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid webhook payload",
    );
    await expectError(
      await send(JSON.stringify({ ...payload, content: "{" })),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid webhook payload",
    );
    for (const change of [
      { event: "unsupported" },
      { user_openid: "unknown" },
      { content: JSON.stringify({ publish_id: "unknown" }) },
    ]) {
      const response = await send(JSON.stringify({ ...payload, ...change }));
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    }
    expect(await receipts()).toHaveLength(0);
    const setStatus = async (
      status: typeof socialAccounts.$inferSelect.status,
    ) =>
      db
        .update(socialAccounts)
        .set({ status })
        .where(eq(socialAccounts.id, account));
    await setStatus(socialAccountStatusSchema.enum.disconnected);
    try {
      expect((await send()).status).toBe(200);
      expect(await receipts()).toHaveLength(0);
    } finally {
      await setStatus(socialAccountStatusSchema.enum.active);
    }
    const responses = await Promise.all([send(), send()]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    const active =
      getTikTokWebhookMode() === tiktokWebhookModeSchema.enum.recheck;
    expect(await receipts()).toMatchObject([
      { event: complete, pollAdvanced: active },
    ]);
    expect((await poll()).runAt.getTime() < future.getTime()).toBe(active);
    const receipt = {
      publishId: id,
      openId: account,
      occurredAt: new Date((now - 60) * 1000),
      event: failed,
    };
    await recordPublishEvent(db, receipt, true);
    expect((await poll()).runAt.getTime()).toBeLessThan(future.getTime());
    await db.update(jobs).set({ runAt: future }).where(eq(jobs.id, id));
    await recordPublishEvent(db, { ...receipt, event: available }, true);
    expect((await poll()).runAt).toEqual(future);
    expect((await receipts()).filter((e) => e.pollAdvanced)).toHaveLength(1);
    for (const patch of [
      { lastError: "backoff" },
      { lastError: null, status: jobState.succeeded },
    ]) {
      await db.delete(events).where(eq(events.publishRecordId, id));
      await db.update(jobs).set(patch).where(eq(jobs.id, id));
      await recordPublishEvent(db, receipt, true);
      expect((await poll()).runAt).toEqual(future);
      expect(await receipts()).toMatchObject([{ pollAdvanced: false }]);
    }
    expect(
      (
        await db.select().from(publishRecords).where(eq(publishRecords.id, id))
      )[0],
    ).toMatchObject({ status, platformPostId: id, publishedAt: null });
  } finally {
    await db.delete(jobs).where(eq(jobs.id, id));
    await db.delete(publishRecords).where(eq(publishRecords.id, id));
    await db
      .delete(systemSettings)
      .where(eq(systemSettings.key, "platform_tiktok"));
  }
  expect(await receipts()).toHaveLength(0);
  await expectError(
    await send(),
    400,
    ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
    "Platform OAuth credentials are missing",
  );
  await db.insert(systemSettings).values({
    key: "platform_tiktok",
    valueJson: { clientId: payload.client_key },
    secretsEncrypted: "not-encrypted",
  });
  try {
    await expectError(
      await send(),
      500,
      ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
      "Platform OAuth credentials could not be decrypted",
    );
  } finally {
    await db
      .delete(systemSettings)
      .where(eq(systemSettings.key, "platform_tiktok"));
  }
}
