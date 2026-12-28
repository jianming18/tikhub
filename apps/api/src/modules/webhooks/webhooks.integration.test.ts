import "reflect-metadata";
import { createHmac, randomUUID } from "node:crypto";
import { NestFactory } from "@nestjs/core";
import {
  createDb,
  type Db,
  jobs,
  mediaFiles,
  quotaTiers,
  socialAccounts,
  storageNodes,
  youtubeSubscriptions as subs,
  syncKey,
  systemSettings,
  users,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import { ERROR_CODES, platformSchema } from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { eq } from "drizzle-orm";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AppModule } from "../../app.module.js";
import { RequestSamplesService } from "../../common/request-samples.service.js";
import { securityHeadersMiddleware } from "../../common/security-headers.middleware.js";
import { SessionService } from "../auth/session.service.js";
import { webhookCases } from "./webhook-cases.js";
import { topicFor } from "./youtube-subscription.service.js";

const databaseUrl = process.env.TIKHUB_ADMIN_TEST_DATABASE_URL;
const webOrigin = process.env.TIKHUB_ADMIN_TEST_ORIGIN;
const master = process.env.ENCRYPTION_MASTER_KEY;
const authSecret = process.env.BETTER_AUTH_SECRET;
const setupToken = process.env.SETUP_TOKEN;
const redisCore = process.env.REDIS_CORE_URL;
const redisCache = process.env.REDIS_CACHE_URL;
const run = Boolean(
  databaseUrl &&
    webOrigin &&
    master &&
    authSecret &&
    setupToken &&
    redisCore &&
    redisCache,
);
const adminTestLockKey = 0x61646d38;
const channel = "UCabcdefghijklmnopqrstuv";

async function lockTestDatabase(db: Db, key: number) {
  const client = await db.$client.connect();
  try {
    await client.query("select pg_advisory_lock($1::bigint)", [key]);
  } catch (error) {
    client.release();
    throw error;
  }
  return async () => {
    try {
      await client.query("select pg_advisory_unlock($1::bigint)", [key]);
    } finally {
      client.release();
    }
  };
}

describe.runIf(run)("WebhooksModule API with PostgreSQL", () => {
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let apiOrigin = "";
  let db: Db;
  let releaseLock: (() => Promise<void>) | undefined;
  const id = randomUUID();
  const user = `webhook-user-${id}`;
  const node = `webhook-node-${id}`;
  const file = `webhook-file-${id}`;
  const account = `webhook-account-${id}`;
  const youtubeAccount = `webhook-youtube-${id}`;
  const callbackId = randomUUID();
  const secret = randomUUID();

  beforeAll(async () => {
    if (!databaseUrl || !webOrigin || !master || !authSecret || !setupToken)
      throw new Error("Missing isolated test environment");
    process.env.DATABASE_URL = databaseUrl;
    process.env.BETTER_AUTH_URL = webOrigin;
    process.env.SETUP_TOKEN = setupToken;
    process.env.ENCRYPTION_MASTER_KEY = master;
    process.env.BETTER_AUTH_SECRET = authSecret;
    process.env.REDIS_CORE_URL = redisCore ?? "";
    process.env.REDIS_CACHE_URL = redisCache ?? "";
    process.env.REDIS_KEY_PREFIX = "tikhub_it_webhooks";
    process.env.API_DISABLE_BACKGROUND_JOBS = "true";
    process.env.YOUTUBE_WEBHOOK_MODE = "recheck";
    delete process.env.TIKTOK_WEBHOOK_MODE;
    delete process.env.TRUST_CADDY_CLIENT_IP;
    delete process.env.CADDY_ADMIN_URL;
    delete process.env.SETUP_TOKEN_FILE;

    db = createDb(databaseUrl);
    releaseLock = await lockTestDatabase(db, adminTestLockKey);
    const [tier] = await db
      .select()
      .from(quotaTiers)
      .where(eq(quotaTiers.isDefault, true));
    if (!tier) throw new Error("Missing default quota tier");
    await db.insert(users).values({
      id: user,
      name: user,
      email: `${user}@example.test`,
      tierId: tier.id,
      lastActiveAt: new Date(),
    });
    await db.insert(storageNodes).values({
      id: node,
      name: node,
      ...r2Fixture("http://127.0.0.1:1", "integration"),
      accessKeyEncrypted: encryptSecret("fixture-access", master),
      secretKeyEncrypted: encryptSecret("fixture-secret", master),
    });
    await db.insert(mediaFiles).values({
      id: file,
      userId: user,
      storageNodeId: node,
      objectKey: file,
      originalFilename: "fixture.mp4",
      mimeType: "video/mp4",
      sizeBytes: 30n,
      status: "ready",
    });
    await db.insert(socialAccounts).values({
      id: account,
      userId: user,
      platform: platformSchema.enum.tiktok,
      platformAccountId: account,
      username: "fixture",
      displayName: "Fixture",
      accessTokenEncrypted: encryptSecret("fixture-oauth", master),
    });
    await db.insert(socialAccounts).values({
      id: youtubeAccount,
      userId: user,
      platform: platformSchema.enum.youtube,
      platformAccountId: channel,
      username: "youtube-fixture",
      displayName: "YouTube Fixture",
      accessTokenEncrypted: encryptSecret("fixture-oauth", master),
    });

    app = await NestFactory.create(AppModule, { bodyParser: false });
    app.setGlobalPrefix("api");
    app.use(securityHeadersMiddleware);
    app.use(express.raw({ type: "*/*", limit: "1mb" }));
    await app.listen(0, "127.0.0.1");
    const address = app.getHttpServer().address();
    if (!address || typeof address === "string")
      throw new Error("API test port unavailable");
    apiOrigin = `http://127.0.0.1:${address.port}`;
    await db.insert(subs).values({
      socialAccountId: youtubeAccount,
      callbackId,
      channelId: channel,
      origin: await app.get(SessionService).siteOrigin(),
      secretEncrypted: encryptSecret(secret, master),
      nextAttemptAt: new Date(Date.now() + 600000),
      pendingUntil: new Date(Date.now() + 600000),
    });
  }, 30_000);

  afterAll(async () => {
    try {
      await app?.close();
      await db.delete(jobs).where(eq(jobs.dedupeKey, syncKey(youtubeAccount)));
      await db.delete(subs).where(eq(subs.socialAccountId, youtubeAccount));
      await db
        .delete(systemSettings)
        .where(eq(systemSettings.key, "platform_tiktok"));
      await db
        .delete(socialAccounts)
        .where(eq(socialAccounts.id, youtubeAccount));
      await db.delete(socialAccounts).where(eq(socialAccounts.id, account));
      await db.delete(mediaFiles).where(eq(mediaFiles.id, file));
      await db.delete(storageNodes).where(eq(storageNodes.id, node));
      await db.delete(users).where(eq(users.id, user));
    } finally {
      await releaseLock?.();
      await db.$client.end();
    }
  });

  it("verifies TikTok callbacks and isolates rechecks from submission", async () => {
    await webhookCases(db, apiOrigin, master ?? "", user, account, file);
  });

  it("verifies YouTube subscriptions and accepts signed Atom notifications", async () => {
    const samples = app.get(RequestSamplesService);
    const recordWebhook = vi.spyOn(samples, "recordWebhook");
    const verifyUrl = (query: Record<string, string>) =>
      `${apiOrigin}/api/webhooks/youtube/${callbackId}?${new URLSearchParams(query)}`;
    const query = {
      "hub.mode": "subscribe",
      "hub.topic": topicFor(channel),
      "hub.lease_seconds": "3600",
      "hub.challenge": "challenge-value",
    };
    const invalidTopic = await fetch(
      verifyUrl({ ...query, "hub.topic": `https://other.invalid/${channel}` }),
    );
    expect(invalidTopic.status).toBe(403);
    expect(await invalidTopic.json()).toEqual({
      ok: false,
      error: {
        code: ERROR_CODES.FORBIDDEN,
        message: "YouTube callback rejected",
      },
    });
    expect(invalidTopic.headers.get("cache-control")).toBe("private, no-store");

    const invalidQuery = await fetch(
      verifyUrl({ "hub.mode": "subscribe", "hub.topic": topicFor(channel) }),
    );
    expect(invalidQuery.status).toBe(400);
    expect(await invalidQuery.json()).toEqual({
      ok: false,
      error: {
        code: ERROR_CODES.VALIDATION_ERROR,
        message: "Invalid YouTube notification",
      },
    });

    const duplicateQuery = await fetch(
      `${verifyUrl(query)}&hub.challenge=second`,
    );
    expect(duplicateQuery.status).toBe(400);

    const verified = await fetch(verifyUrl(query));
    expect(verified.status).toBe(200);
    expect(await verified.text()).toBe("challenge-value");
    expect(verified.headers.get("content-type")).toBe(
      "text/plain; charset=utf-8",
    );
    expect(verified.headers.get("cache-control")).toBe("no-store");
    expect(verified.headers.get("x-content-type-options")).toBe("nosniff");
    expect(verified.headers.get("x-frame-options")).toBe("DENY");

    const replayVerify = await fetch(verifyUrl(query));
    expect(replayVerify.status).toBe(403);
    expect(await replayVerify.json()).toMatchObject({
      ok: false,
      error: { code: ERROR_CODES.FORBIDDEN },
    });

    const atom = (day: number, source = channel) =>
      `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015"><entry><yt:channelId>${source}</yt:channelId><yt:videoId>a123456789b</yt:videoId><updated>2025-01-0${day}T01:00:00Z</updated></entry></feed>`;
    const notify = (body: string, signature?: string) =>
      fetch(`${apiOrigin}/api/webhooks/youtube/${callbackId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/atom+xml",
          "X-Hub-Signature":
            signature ??
            `sha1=${createHmac("sha1", secret).update(body).digest("hex")}`,
        },
        body,
      });
    const invalidSignature = await notify(atom(1), `sha1=${"0".repeat(40)}`);
    expect(invalidSignature.status).toBe(403);
    expect(await invalidSignature.json()).toEqual({
      ok: false,
      error: {
        code: ERROR_CODES.FORBIDDEN,
        message: "YouTube callback rejected",
      },
    });
    expect(invalidSignature.headers.get("cache-control")).toBe(
      "private, no-store",
    );

    const invalidXml = await notify(atom(1, "UCzzzzzzzzzzzzzzzzzzzzzz"));
    expect(invalidXml.status).toBe(400);
    expect(await invalidXml.json()).toEqual({
      ok: false,
      error: {
        code: ERROR_CODES.VALIDATION_ERROR,
        message: "Invalid YouTube notification",
      },
    });

    const oversized = await notify("x".repeat(128 * 1024 + 1));
    expect(oversized.status).toBe(400);
    expect(await oversized.json()).toMatchObject({
      ok: false,
      error: { code: ERROR_CODES.VALIDATION_ERROR },
    });

    const accepted = await notify(atom(2));
    expect(accepted.status).toBe(204);
    expect(await accepted.text()).toBe("");
    expect(accepted.headers.get("cache-control")).toBe("no-store");
    expect(accepted.headers.get("content-type")).toBe(
      "text/plain; charset=utf-8",
    );
    expect(accepted.headers.get("x-content-type-options")).toBe("nosniff");
    expect(
      await db
        .select()
        .from(jobs)
        .where(eq(jobs.dedupeKey, syncKey(youtubeAccount))),
    ).toMatchObject([
      {
        type: "sync_account",
        payload: { socialAccountId: youtubeAccount, userId: user },
      },
    ]);

    const duplicate = await notify(atom(2));
    expect(duplicate.status).toBe(204);
    const older = await notify(atom(1));
    expect(older.status).toBe(204);
    expect(
      await db
        .select()
        .from(jobs)
        .where(eq(jobs.dedupeKey, syncKey(youtubeAccount))),
    ).toHaveLength(1);

    expect(recordWebhook).toHaveBeenCalledWith(
      platformSchema.enum.youtube,
      "invalidSignature",
    );
    expect(recordWebhook).toHaveBeenCalledWith(
      platformSchema.enum.youtube,
      "rejected",
    );
    expect(recordWebhook).toHaveBeenCalledWith(
      platformSchema.enum.youtube,
      "processed",
    );
    expect(recordWebhook).toHaveBeenCalledWith(
      platformSchema.enum.youtube,
      "duplicate",
    );
    recordWebhook.mockRestore();
  });
});
