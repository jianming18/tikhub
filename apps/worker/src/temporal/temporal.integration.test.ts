import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { Client } from "@temporalio/client";
import { WorkflowExecutionAlreadyStartedError } from "@temporalio/client";
import type { NativeConnection } from "@temporalio/worker";
import {
  adminMetricEvents,
  createDb,
  type Db,
  jobState,
  jobs,
  jobType,
  mediaFiles,
  nextDelivery,
  platformRequests,
  publishRecords,
  quotaTiers,
  socialAccounts,
  storageNodes,
  taskExecutions,
  userNotificationDeliveries,
  users,
  workerHeartbeats,
  youtubeRevocations,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  coverStatusSchema,
  mediaFileStatusSchema,
  platformEndpointSchema,
  platformOutcomeSchema,
  platformSchema,
  publishStatusSchema,
  uploadScopes,
  utcDay,
  WORKER_FAILURE_CODES,
  workerHeartbeatStatusSchema,
} from "@tikhub/shared";
import {
  createLogger,
  encryptSecret,
  parseWorkerEnv,
} from "@tikhub/shared/server";
import { and, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeRedis } from "../redis.js";
import { runWorker } from "../runtime.js";
import { reconcileJob } from "./activities.js";
import { connectTemporal } from "./client.js";
import { jobWorkflowNames, workflowIdFor } from "./contracts.js";
import { dispatchTemporal, workflowStartOptions } from "./dispatcher.js";
import { type S3Fixture, startS3Fixture } from "./temporal-fixture-cases.js";

const databaseUrl = process.env.TIKHUB_WORKER_TEST_DATABASE_URL;
const temporalAddress = process.env.TIKHUB_TEMPORAL_ADDRESS;
const redisTest = process.env.TIKHUB_REDIS_TEST === "1";
const enabled = Boolean(databaseUrl && temporalAddress && redisTest);
const master = "82".repeat(32);
const publication = publishStatusSchema.enum;
const media = mediaFileStatusSchema.enum;
const workerState = workerHeartbeatStatusSchema.enum;
const ffmpegAvailable = ["ffmpeg", "ffprobe"].every(
  (name) => spawnSync(name, ["-version"]).status === 0,
);
vi.setConfig({ testTimeout: 30_000 });

describe.runIf(enabled)("Temporal worker integration", () => {
  let adminDb: Db;
  let db: Db;
  let tempDbName = "";
  let s3: S3Fixture;
  let env: ReturnType<typeof parseWorkerEnv>;
  let logger: ReturnType<typeof createLogger>;
  let connection: NativeConnection;
  let client: Client;
  let stop: AbortController | undefined;
  let workerRun: Promise<void> | undefined;
  let workerId = randomUUID();
  const prefix = randomUUID();
  const id = (name: string) => `${prefix}-${name}`;

  async function startWorker() {
    stop = new AbortController();
    workerId = randomUUID();
    const run = runWorker(db, env, logger, stop.signal, workerId);
    workerRun = run;
    run.catch((error) =>
      logger.error({ err: error }, "Temporal worker exited"),
    );
    for (let attempt = 0; attempt < 100; attempt++) {
      const [heartbeat] = await db
        .select()
        .from(workerHeartbeats)
        .where(eq(workerHeartbeats.workerId, workerId));
      if (heartbeat?.status === workerState.running) return;
      await sleep(200);
    }
    throw new Error("Temporal worker did not start");
  }

  async function stopWorker() {
    if (!stop) return;
    stop.abort();
    await Promise.race([
      workerRun?.catch(() => undefined),
      sleep(10_000, undefined, { ref: false }).then(() => {
        throw new Error("Temporal worker did not stop");
      }),
    ]);
    stop = undefined;
    workerRun = undefined;
  }

  async function createMedia(
    name: string,
    values: Partial<typeof mediaFiles.$inferInsert> = {},
  ) {
    const fileId = id(name);
    await db.insert(mediaFiles).values({
      id: fileId,
      userId: id("user"),
      storageNodeId: id("node"),
      objectKey: fileId,
      originalFilename: `${name}.mp4`,
      mimeType: "video/mp4",
      sizeBytes: 4n,
      status: media.ready,
      width: 720,
      height: 1280,
      videoCodec: "h264",
      durationSeconds: 1,
      ...values,
    });
    return fileId;
  }

  async function createPublishRecord(
    name: string,
    platform: "tiktok" | "youtube",
    values: Partial<typeof publishRecords.$inferInsert> = {},
  ) {
    const recordId = id(name);
    const scheduledAt =
      values.scheduledAt instanceof Date ? values.scheduledAt : new Date();
    await db.insert(publishRecords).values({
      id: recordId,
      userId: id("user"),
      socialAccountId: platform === "tiktok" ? id("tiktok") : id("youtube"),
      mediaFileId: id("file"),
      platform,
      caption: "Fixture caption",
      title: "Fixture title",
      status: publication.queued,
      scheduledAt,
      quotaDate: utcDay(scheduledAt),
      platformParams:
        platform === "tiktok"
          ? {
              tiktok: {
                visibility: "public",
                disableComments: true,
                disableDuet: true,
                disableStitch: true,
                commercialContent: false,
              },
            }
          : {
              youtube: {
                categoryId: "22",
                visibility: "public",
                madeForKids: false,
              },
            },
      ...values,
    });
    return recordId;
  }

  async function insertJob(
    name: string,
    type: (typeof jobType)[keyof typeof jobType],
    payload: Record<string, unknown>,
    values: Partial<typeof jobs.$inferInsert> = {},
  ) {
    const jobId = id(name);
    const [row] = await db
      .insert(jobs)
      .values({ id: jobId, type, payload, ...values })
      .returning();
    return row;
  }

  async function jobRow(jobId: string) {
    return (await db.select().from(jobs).where(eq(jobs.id, jobId)))[0];
  }

  async function waitForJob(
    jobId: string,
    status: (typeof jobState)[keyof typeof jobState],
  ) {
    await expect
      .poll(async () => (await jobRow(jobId))?.status, { timeout: 20_000 })
      .toBe(status);
    return jobRow(jobId);
  }

  function stubTikTokPublish(options: { failInit?: boolean } = {}) {
    const calls: string[] = [];
    const fetchStub = vi.fn(async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
      if (url.pathname.includes("creator_info/query"))
        return Response.json({
          error: { code: "ok" },
          data: {
            creator_nickname: "Creator",
            privacy_level_options: ["SELF_ONLY", "PUBLIC_TO_EVERYONE"],
            comment_disabled: true,
            duet_disabled: true,
            stitch_disabled: true,
            max_video_post_duration_sec: 600,
          },
        });
      if (url.pathname.includes("video/init")) {
        if (options.failInit) throw new TypeError("network lost");
        return Response.json({
          error: { code: "ok" },
          data: {
            publish_id: "publish-1",
            upload_url: "https://upload.example.test/part",
          },
        });
      }
      if (url.hostname === "upload.example.test")
        return new Response(null, { status: 201 });
      if (url.pathname.includes("status/fetch"))
        return Response.json({
          error: { code: "ok" },
          data: {
            status: "PUBLISH_COMPLETE",
            publicaly_available_post_id: ["998877"],
          },
        });
      throw new Error(`Unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchStub);
    return { calls, fetchStub };
  }

  beforeAll(async () => {
    adminDb = createDb(databaseUrl ?? "postgresql://localhost/unused");
    tempDbName = `tikhub_test_temporal_${randomUUID().slice(0, 8)}`;
    await adminDb.$client.query(`create database "${tempDbName}"`);
    const url = new URL(databaseUrl ?? "postgresql://localhost/unused");
    url.pathname = `/${tempDbName}`;
    db = createDb(url.toString());
    await migrate(db, {
      migrationsFolder: fileURLToPath(
        new URL("../../../../packages/db/drizzle/", import.meta.url),
      ),
    });
    const tierId = id("tier");
    await db.insert(quotaTiers).values({
      id: tierId,
      name: tierId,
      isDefault: true,
      maxAccounts: 5,
      maxDailyPublishes: 10,
      maxStorageBytes: 5n * 1024n * 1024n * 1024n,
      maxFileSizeBytes: 1024n * 1024n * 1024n,
    });
    await db.insert(users).values({
      id: id("user"),
      name: "Temporal test",
      email: `${prefix}@example.test`,
      tierId,
    });
    await db.insert(socialAccounts).values([
      {
        id: id("tiktok"),
        userId: id("user"),
        platform: platformSchema.enum.tiktok,
        platformAccountId: "tiktok-open",
        username: "temporal",
        displayName: "Temporal",
        grantedScopes: [
          "user.info.basic",
          "user.info.profile",
          "user.info.stats",
          "video.publish",
          "video.list",
        ],
        accessTokenEncrypted: encryptSecret("tiktok-token", master),
        nextSyncAt: new Date(Date.now() + 86_400_000),
      },
      {
        id: id("youtube"),
        userId: id("user"),
        platform: platformSchema.enum.youtube,
        platformAccountId: "youtube-channel",
        username: "temporal",
        displayName: "Temporal",
        grantedScopes: [uploadScopes.youtube],
        accessTokenEncrypted: encryptSecret("youtube-token", master),
        nextSyncAt: new Date(Date.now() + 86_400_000),
      },
    ]);
    s3 = await startS3Fixture();
    await db.insert(storageNodes).values({
      id: id("node"),
      name: id("node"),
      ...r2Fixture(s3.endpoint, "video-fixture"),
      accessKeyEncrypted: encryptSecret("local-key", master),
      secretKeyEncrypted: encryptSecret("local-secret", master),
      nextSyncAt: new Date(Date.now() + 86_400_000),
    });
    await createMedia("file");
    env = parseWorkerEnv({
      DATABASE_URL: url.toString(),
      ENCRYPTION_MASTER_KEY: master,
      NODE_ENV: "test",
      TEMPORAL_ADDRESS: temporalAddress ?? "127.0.0.1:7233",
      TEMPORAL_NAMESPACE: process.env.TIKHUB_TEMPORAL_NAMESPACE ?? "default",
      WORKER_PUBLISH_CONCURRENCY: "3",
      WORKER_SYNC_CONCURRENCY: "5",
      WORKER_CLEANUP_CONCURRENCY: "3",
      WORKER_MEDIA_CONCURRENCY: "1",
    });
    logger = createLogger({ service: "worker-temporal-test" });
    const connected = await connectTemporal(env);
    connection = connected.connection;
    client = connected.client;
    await startWorker();
    await client.schedule.getHandle("tikhub-maintenance").pause();
  });

  afterAll(async () => {
    await stopWorker();
    await connection?.close();
    s3?.close();
    await db?.$client.end();
    if (adminDb && tempDbName) {
      await adminDb.$client.query(
        "select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()",
        [tempDbName],
      );
      await adminDb.$client.query(`drop database if exists "${tempDbName}"`);
      await adminDb.$client.end();
    }
    closeRedis();
  });

  it("publishes and polls a TikTok video through Temporal", async () => {
    const mediaId = await createMedia("publish-media");
    const recordId = await createPublishRecord("publish-record", "tiktok", {
      mediaFileId: mediaId,
    });
    const { calls } = stubTikTokPublish();
    try {
      const job = await insertJob(
        "publish-job",
        jobType.publish_video,
        { publishRecordId: recordId, userId: id("user") },
        { dedupeKey: `publish:${recordId}`, maxAttempts: 1 },
      );
      await waitForJob(job.id, jobState.succeeded);
      const [dispatched] = await db
        .select()
        .from(jobs)
        .where(eq(jobs.id, job.id));
      expect(dispatched.dispatchedAt).not.toBeNull();
      const [record] = await db
        .select()
        .from(publishRecords)
        .where(eq(publishRecords.id, recordId));
      expect(record).toMatchObject({
        status: publication.platform_accepted,
        platformPostId: "publish-1",
      });
      const [poll] = await db
        .select()
        .from(jobs)
        .where(
          and(
            eq(jobs.dedupeKey, `poll:${recordId}`),
            eq(jobs.status, jobState.queued),
          ),
        );
      expect(poll).toBeDefined();
      expect(poll.maxAttempts).toBe(90);
      await db
        .update(jobs)
        .set({ runAt: sql`now()`, dispatchAfter: sql`now()` })
        .where(eq(jobs.id, poll.id));
      await waitForJob(poll.id, jobState.succeeded);
      const [published] = await db
        .select()
        .from(publishRecords)
        .where(eq(publishRecords.id, recordId));
      expect(published).toMatchObject({
        status: publication.published,
        platformPostId: "998877",
      });
      expect(calls.filter((call) => call.includes("video/init"))).toHaveLength(
        1,
      );
      expect(
        calls.filter((call) => call.includes("status/fetch")),
      ).toHaveLength(1);
      const executions = await db
        .select()
        .from(taskExecutions)
        .where(eq(taskExecutions.jobId, job.id));
      expect(executions).toMatchObject([
        { attempt: 1, result: jobState.succeeded },
      ]);
      const metrics = await db
        .select()
        .from(adminMetricEvents)
        .where(
          and(
            eq(adminMetricEvents.metric, "queue_wait"),
            eq(adminMetricEvents.eventKey, job.id),
          ),
        );
      expect(metrics).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("syncs an account through Temporal", async () => {
    const accountId = id("sync-account");
    await db.insert(socialAccounts).values({
      id: accountId,
      userId: id("user"),
      platform: platformSchema.enum.tiktok,
      platformAccountId: "sync-open",
      username: "sync",
      displayName: "Sync",
      grantedScopes: ["user.info.basic", "video.list"],
      accessTokenEncrypted: encryptSecret("sync-token", master),
      nextSyncAt: new Date(Date.now() + 86_400_000),
    });
    const fetchStub = vi.fn(async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.includes("user/info"))
        return Response.json({
          data: { user: { open_id: "sync-open", display_name: "Sync" } },
          error: { code: "ok" },
        });
      if (url.pathname.includes("video/list"))
        return Response.json({
          error: { code: "ok" },
          data: {
            has_more: false,
            cursor: 0,
            videos: [
              {
                id: "video-1",
                share_count: 1,
                view_count: 2,
                cover_image_url: "https://example.test/cover.jpg",
                share_url: "https://example.test/video/1",
              },
            ],
          },
        });
      throw new Error(`Unexpected fetch ${url} ${init?.method ?? ""}`);
    });
    vi.stubGlobal("fetch", fetchStub);
    try {
      const job = await insertJob(
        "sync-job",
        jobType.sync_account,
        { socialAccountId: accountId, userId: id("user") },
        { dedupeKey: `sync:account:${accountId}` },
      );
      await waitForJob(job.id, jobState.succeeded);
      const [account] = await db
        .select()
        .from(socialAccounts)
        .where(eq(socialAccounts.id, accountId));
      expect(account.lastSyncedAt).not.toBeNull();
      expect(account.lastSyncError).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("cleans up an object through Temporal", async () => {
    const [before] = await db
      .select({ usedBytes: storageNodes.usedBytes })
      .from(storageNodes)
      .where(eq(storageNodes.id, id("node")));
    const fileId = id("cleanup-file");
    const size = 4n;
    await db
      .update(storageNodes)
      .set({ usedBytes: sql`${storageNodes.usedBytes}+${size}` })
      .where(eq(storageNodes.id, id("node")));
    await db.insert(mediaFiles).values({
      id: fileId,
      userId: id("user"),
      storageNodeId: id("node"),
      objectKey: fileId,
      originalFilename: "cleanup.mp4",
      mimeType: "video/mp4",
      sizeBytes: size,
      status: media.deleting,
      cleanupAccountingGeneration: 0n,
    });
    const job = await insertJob(
      "cleanup-job",
      jobType.cleanup_object,
      { mediaFileId: fileId, userId: id("user") },
      { dedupeKey: `cleanup:${fileId}` },
    );
    await waitForJob(job.id, jobState.succeeded);
    const [file] = await db
      .select()
      .from(mediaFiles)
      .where(eq(mediaFiles.id, fileId));
    expect(file.status).toBe(media.deleted);
    const [node] = await db
      .select()
      .from(storageNodes)
      .where(eq(storageNodes.id, id("node")));
    expect(node.usedBytes).toBe(before.usedBytes);
  });

  it("sets a YouTube cover through Temporal", async () => {
    const coverId = randomUUID();
    const coverBytes = Buffer.from("ffd8ffd9", "hex");
    s3.setClip(coverBytes);
    await db.insert(mediaFiles).values({
      id: coverId,
      userId: id("user"),
      storageNodeId: id("node"),
      coverForId: id("file"),
      objectKey: coverId,
      originalFilename: "cover.jpg",
      mimeType: "image/jpeg",
      sizeBytes: BigInt(coverBytes.length),
      status: media.ready,
    });
    const recordId = id("cover-record");
    await db.insert(publishRecords).values({
      id: recordId,
      userId: id("user"),
      socialAccountId: id("youtube"),
      mediaFileId: id("file"),
      platform: platformSchema.enum.youtube,
      status: publication.platform_accepted,
      platformPostId: "yt-post-1",
      coverStatus: coverStatusSchema.enum.pending,
      scheduledAt: new Date(),
      quotaDate: utcDay(),
      platformParams: {
        youtube: {
          categoryId: "22",
          visibility: "public",
          madeForKids: false,
          coverFileId: coverId,
        },
      },
    });
    const fetchStub = vi.fn(async (input: URL | string) => {
      const url = new URL(String(input));
      if (url.pathname.includes("thumbnails/set"))
        return new Response(null, { status: 200 });
      throw new Error(`Unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchStub);
    try {
      const job = await insertJob(
        "cover-job",
        jobType.set_youtube_cover,
        { userId: id("user"), publishRecordId: recordId, postId: "yt-post-1" },
        { dedupeKey: `cover:${recordId}` },
      );
      await waitForJob(job.id, jobState.succeeded);
      const [record] = await db
        .select()
        .from(publishRecords)
        .where(eq(publishRecords.id, recordId));
      expect(record.coverStatus).toBe(coverStatusSchema.enum.applied);
    } finally {
      vi.unstubAllGlobals();
      s3.setClip(undefined);
    }
  });

  it.runIf(ffmpegAvailable)("inspects media through Temporal", async () => {
    const clip = execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=s=320x240:r=10:d=1",
      "-c:v",
      "mpeg4",
      "-movflags",
      "frag_keyframe+empty_moov",
      "-f",
      "mp4",
      "pipe:1",
    ]);
    s3.setClip(clip);
    const fileId = id("inspect-file");
    const size = BigInt(clip.length);
    const [before] = await db
      .select({ usedBytes: storageNodes.usedBytes })
      .from(storageNodes)
      .where(eq(storageNodes.id, id("node")));
    await db
      .update(storageNodes)
      .set({ usedBytes: sql`${storageNodes.usedBytes}+${size}` })
      .where(eq(storageNodes.id, id("node")));
    await db.insert(mediaFiles).values({
      id: fileId,
      userId: id("user"),
      storageNodeId: id("node"),
      objectKey: fileId,
      originalFilename: "clip.mp4",
      mimeType: "video/mp4",
      sizeBytes: size,
      status: media.ready,
    });
    try {
      const job = await insertJob("inspect-job", jobType.inspect_media, {
        userId: id("user"),
        mediaFileId: fileId,
      });
      await waitForJob(job.id, jobState.succeeded);
      const [file] = await db
        .select()
        .from(mediaFiles)
        .where(eq(mediaFiles.id, fileId));
      expect(file).toMatchObject({
        width: 320,
        height: 240,
        durationSeconds: 1,
        videoCodec: "mpeg4",
        thumbnailPending: false,
        thumbnailKey: `${fileId}.generated.jpg`,
      });
      expect(s3.getCover()?.subarray(0, 2)).toEqual(Buffer.from([255, 216]));
      const [after] = await db
        .select({ usedBytes: storageNodes.usedBytes })
        .from(storageNodes)
        .where(eq(storageNodes.id, id("node")));
      expect(after.usedBytes).toBe(
        before.usedBytes + size + BigInt(s3.getCover()?.length ?? 0),
      );
    } finally {
      s3.setClip(undefined);
    }
  });

  it("syncs R2 usage through Temporal", async () => {
    const nodeId = id("r2-node");
    const fixture = r2Fixture(s3.endpoint, "r2-bucket");
    const [node] = await db
      .insert(storageNodes)
      .values({
        ...fixture,
        id: nodeId,
        name: nodeId,
        accessKeyEncrypted: encryptSecret("fake", master),
        secretKeyEncrypted: encryptSecret("fake", master),
        analyticsEncrypted: encryptSecret("fake-analytics", master),
        operationsAt: new Date(),
        syncError: null,
        nextSyncAt: new Date(Date.now() + 3_600_000),
      })
      .returning();
    const fetchStub = vi.fn(async (input: URL | string) => {
      const url = new URL(String(input));
      if (url.hostname === "api.cloudflare.com")
        return Response.json({
          data: {
            viewer: {
              accounts: [
                {
                  capacity: [
                    {
                      dimensions: {
                        datetime: new Date(Date.now() - 1000).toISOString(),
                      },
                      max: { payloadSize: 33, metadataSize: 1 },
                    },
                  ],
                  requests: [
                    {
                      dimensions: {
                        actionType: "GetObject",
                        actionStatus: "success",
                      },
                      sum: { requests: 3 },
                    },
                  ],
                },
              ],
            },
          },
        });
      throw new Error(`Unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchStub);
    try {
      const job = await insertJob(
        "r2-job",
        jobType.r2_usage_sync,
        { nodeId, version: node.configVersion },
        { dedupeKey: `r2:${nodeId}` },
      );
      await waitForJob(job.id, jobState.succeeded);
      const [synced] = await db
        .select()
        .from(storageNodes)
        .where(eq(storageNodes.id, nodeId));
      expect(synced).toMatchObject({
        objectBytes: 34n,
        classB: 3,
        classA: 0,
        syncError: null,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("revokes a YouTube token through Temporal", async () => {
    const job = await insertJob(
      "revoke-job",
      jobType.revoke_youtube,
      {},
      { maxAttempts: 300 },
    );
    await db.insert(youtubeRevocations).values({
      jobId: job.id,
      channelKey: createHash("sha256").update(id("channel")).digest("hex"),
      tokenEncrypted: encryptSecret("refresh-token", master),
    });
    const fetchStub = vi.fn(async (input: URL | string) => {
      const url = new URL(String(input));
      if (url.hostname === "oauth2.googleapis.com") return new Response("");
      throw new Error(`Unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchStub);
    try {
      await waitForJob(job.id, jobState.succeeded);
      const rows = await db
        .select()
        .from(youtubeRevocations)
        .where(eq(youtubeRevocations.jobId, job.id));
      expect(rows).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("drains a legacy notification through Temporal", async () => {
    const deliveryId = id("delivery");
    const now = new Date();
    await db.insert(userNotificationDeliveries).values({
      id: deliveryId,
      userId: id("user"),
      mergeKey: deliveryId,
      windowStart: now,
      sendAfter: now,
      status: "pending",
    });
    const job = await insertJob("notification-job", jobType.send_notification, {
      userId: id("user"),
      deliveryId,
    });
    await waitForJob(job.id, jobState.cancelled);
    const [delivery] = await db
      .select()
      .from(userNotificationDeliveries)
      .where(eq(userNotificationDeliveries.id, deliveryId));
    expect(delivery.status).toBe("suppressed");
  });

  it("runs maintenance through the Temporal schedule", async () => {
    const handle = client.schedule.getHandle("tikhub-maintenance");
    const description = await handle.describe();
    expect(description.spec.intervals).toMatchObject([{ every: 15000 }]);
    expect(description.action).toMatchObject({
      type: "startWorkflow",
      workflowType: "maintenanceWorkflow",
      taskQueue: "tikhub-main",
    });
    expect(description.policies.overlap).toBe("SKIP");
    await handle.unpause();
    const requestId = id("old-request");
    await db.insert(platformRequests).values({
      id: requestId,
      platform: platformSchema.enum.tiktok,
      endpoint: platformEndpointSchema.enum.identity,
      outcome: platformOutcomeSchema.enum.success,
      elapsedMs: 0,
      occurredAt: new Date(Date.now() - 4 * 86_400_000),
    });
    await handle.trigger();
    await expect
      .poll(
        async () =>
          (
            await db
              .select()
              .from(platformRequests)
              .where(eq(platformRequests.id, requestId))
          ).length,
        { timeout: 20_000 },
      )
      .toBe(0);
    await handle.pause();
    expect((await handle.describe()).state.paused).toBe(true);
  });

  it("waits for runAt, then reschedules to a new delivery and executes once", async () => {
    const mediaId = await createMedia("reschedule-media");
    const recordId = await createPublishRecord("reschedule-record", "tiktok", {
      mediaFileId: mediaId,
      scheduledAt: new Date(Date.now() + 3_600_000),
    });
    const { calls } = stubTikTokPublish();
    try {
      const job = await insertJob(
        "reschedule-job",
        jobType.publish_video,
        { publishRecordId: recordId, userId: id("user") },
        {
          dedupeKey: `publish:${recordId}`,
          maxAttempts: 1,
          runAt: new Date(Date.now() + 3_600_000),
        },
      );
      await sleep(1500);
      const [waiting] = await db.select().from(jobs).where(eq(jobs.id, job.id));
      expect(waiting).toMatchObject({
        status: jobState.queued,
        dispatchedAt: null,
      });
      expect(calls).toEqual([]);
      const oldDeliveryId = job.deliveryId;
      await db.transaction(async (tx) => {
        await tx
          .update(jobs)
          .set({ ...nextDelivery(), runAt: sql`now()` })
          .where(eq(jobs.id, job.id));
        await tx
          .update(publishRecords)
          .set({
            scheduledAt: sql`now()`,
            quotaDate: sql`(now() at time zone 'UTC')::date`,
          })
          .where(eq(publishRecords.id, recordId));
      });
      await waitForJob(job.id, jobState.succeeded);
      const [record] = await db
        .select()
        .from(publishRecords)
        .where(eq(publishRecords.id, recordId));
      expect(record.status).toBe(publication.platform_accepted);
      expect(calls.filter((call) => call.includes("video/init"))).toHaveLength(
        1,
      );
      await expect(
        client.workflow
          .getHandle(workflowIdFor(job.id, oldDeliveryId))
          .describe(),
      ).rejects.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("cancels a future publish without starting a workflow", async () => {
    const mediaId = await createMedia("cancel-media");
    const recordId = await createPublishRecord("cancel-record", "tiktok", {
      mediaFileId: mediaId,
      scheduledAt: new Date(Date.now() + 3_600_000),
    });
    const { calls } = stubTikTokPublish();
    try {
      const job = await insertJob(
        "cancel-job",
        jobType.publish_video,
        { publishRecordId: recordId, userId: id("user") },
        {
          dedupeKey: `publish:${recordId}`,
          maxAttempts: 1,
          runAt: new Date(Date.now() + 3_600_000),
        },
      );
      await db.transaction(async (tx) => {
        await tx
          .update(jobs)
          .set({ status: jobState.cancelled })
          .where(eq(jobs.id, job.id));
        await tx
          .update(publishRecords)
          .set({ status: publication.cancelled })
          .where(eq(publishRecords.id, recordId));
      });
      await sleep(1500);
      const [row] = await db.select().from(jobs).where(eq(jobs.id, job.id));
      expect(row.status).toBe(jobState.cancelled);
      expect(calls).toEqual([]);
      await expect(
        client.workflow
          .getHandle(workflowIdFor(job.id, job.deliveryId))
          .describe(),
      ).rejects.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("ignores an obsolete delivery workflow after reschedule", async () => {
    const mediaId = await createMedia("old-delivery-media");
    const recordId = await createPublishRecord(
      "old-delivery-record",
      "tiktok",
      { mediaFileId: mediaId },
    );
    const { calls } = stubTikTokPublish();
    try {
      const job = await insertJob(
        "old-delivery-job",
        jobType.publish_video,
        { publishRecordId: recordId, userId: id("user") },
        { dedupeKey: `publish:${recordId}`, maxAttempts: 1 },
      );
      const oldDeliveryId = job.deliveryId;
      await db
        .update(jobs)
        .set({ ...nextDelivery(), runAt: sql`now()` })
        .where(eq(jobs.id, job.id));
      const handle = await client.workflow.start(
        jobWorkflowNames.publish_video,
        workflowStartOptions({
          id: job.id,
          type: jobType.publish_video,
          deliveryId: oldDeliveryId,
        }),
      );
      await expect(handle.result()).resolves.toEqual({ status: "not_claimed" });
      await waitForJob(job.id, jobState.succeeded);
      expect(calls.filter((call) => call.includes("video/init"))).toHaveLength(
        1,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("deduplicates concurrent starts and rejects reusing a completed workflow id", async () => {
    const mediaId = await createMedia("duplicate-media");
    const recordId = await createPublishRecord("duplicate-record", "tiktok", {
      mediaFileId: mediaId,
    });
    const { calls } = stubTikTokPublish();
    try {
      const job = await insertJob(
        "duplicate-job",
        jobType.publish_video,
        { publishRecordId: recordId, userId: id("user") },
        { dedupeKey: `publish:${recordId}`, maxAttempts: 1 },
      );
      const options = workflowStartOptions({
        id: job.id,
        type: jobType.publish_video,
        deliveryId: job.deliveryId,
      });
      const [first, second] = await Promise.all([
        client.workflow.start(jobWorkflowNames.publish_video, options),
        client.workflow.start(jobWorkflowNames.publish_video, options),
      ]);
      expect(first.workflowId).toBe(second.workflowId);
      await waitForJob(job.id, jobState.succeeded);
      await expect(first.result()).resolves.toEqual({ status: "settled" });
      expect(calls.filter((call) => call.includes("video/init"))).toHaveLength(
        1,
      );
      await expect(
        client.workflow.start(jobWorkflowNames.publish_video, options),
      ).rejects.toBeInstanceOf(WorkflowExecutionAlreadyStartedError);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("restarts the worker and executes queued work once", async () => {
    await stopWorker();
    const mediaId = await createMedia("restart-media");
    const recordId = await createPublishRecord("restart-record", "tiktok", {
      mediaFileId: mediaId,
    });
    const { calls } = stubTikTokPublish();
    try {
      const job = await insertJob(
        "restart-job",
        jobType.publish_video,
        { publishRecordId: recordId, userId: id("user") },
        { dedupeKey: `publish:${recordId}`, maxAttempts: 1 },
      );
      const handle = await client.workflow.start(
        jobWorkflowNames.publish_video,
        workflowStartOptions({
          id: job.id,
          type: jobType.publish_video,
          deliveryId: job.deliveryId,
        }),
      );
      await sleep(1000);
      const [queued] = await db.select().from(jobs).where(eq(jobs.id, job.id));
      expect(queued.status).toBe(jobState.queued);
      await startWorker();
      await waitForJob(job.id, jobState.succeeded);
      await expect(handle.result()).resolves.toEqual({ status: "settled" });
      expect(calls.filter((call) => call.includes("video/init"))).toHaveLength(
        1,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reconciles an expired lease into manual_review and waits for a valid lease", async () => {
    const mediaId = await createMedia("reconcile-media");
    const recordId = await createPublishRecord("reconcile-record", "tiktok", {
      mediaFileId: mediaId,
      status: publication.running,
    });
    const jobId = id("reconcile-job");
    const deliveryId = randomUUID();
    await db.insert(jobs).values({
      id: jobId,
      type: jobType.publish_video,
      status: jobState.running,
      attempts: 1,
      maxAttempts: 1,
      lockedBy: "dead-worker",
      lockedAt: new Date(Date.now() - 120_000),
      lockedUntil: new Date(Date.now() + 60_000),
      deliveryId,
      payload: { publishRecordId: recordId, userId: id("user") },
    });
    expect(
      await reconcileJob(db, {
        jobId,
        deliveryId,
        type: jobType.publish_video,
      }),
    ).toMatchObject({ status: "waiting" });
    await db
      .update(jobs)
      .set({ lockedUntil: new Date(Date.now() - 1000) })
      .where(eq(jobs.id, jobId));
    expect(
      await reconcileJob(db, {
        jobId,
        deliveryId,
        type: jobType.publish_video,
      }),
    ).toEqual({ status: "reconciled" });
    const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    expect(job.status).toBe(jobState.failed);
    const [record] = await db
      .select()
      .from(publishRecords)
      .where(eq(publishRecords.id, recordId));
    expect(record).toMatchObject({
      status: publication.manual_review,
      errorCode: WORKER_FAILURE_CODES.PUBLICATION_RESULT_UNKNOWN,
    });
  });

  it("turns an unknown publication result into manual_review without retrying", async () => {
    const mediaId = await createMedia("unknown-media");
    const recordId = await createPublishRecord("unknown-record", "tiktok", {
      mediaFileId: mediaId,
    });
    const { calls } = stubTikTokPublish({ failInit: true });
    try {
      const job = await insertJob(
        "unknown-job",
        jobType.publish_video,
        { publishRecordId: recordId, userId: id("user") },
        { dedupeKey: `publish:${recordId}`, maxAttempts: 1 },
      );
      await waitForJob(job.id, jobState.failed);
      const [record] = await db
        .select()
        .from(publishRecords)
        .where(eq(publishRecords.id, recordId));
      expect(record).toMatchObject({
        status: publication.manual_review,
        errorCode: WORKER_FAILURE_CODES.PUBLICATION_RESULT_UNKNOWN,
      });
      expect(calls.filter((call) => call.includes("video/init"))).toHaveLength(
        1,
      );
      const [row] = await db.select().from(jobs).where(eq(jobs.id, job.id));
      expect(row.attempts).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reschedules a future publish while the worker is stopped and executes once at the new time", async () => {
    await stopWorker();
    const mediaId = await createMedia("reschedule-stopped-media");
    const recordId = await createPublishRecord(
      "reschedule-stopped-record",
      "tiktok",
      {
        mediaFileId: mediaId,
        scheduledAt: new Date(Date.now() + 3_600_000),
      },
    );
    const { calls } = stubTikTokPublish();
    try {
      const job = await insertJob(
        "reschedule-stopped-job",
        jobType.publish_video,
        { publishRecordId: recordId, userId: id("user") },
        {
          dedupeKey: `publish:${recordId}`,
          maxAttempts: 1,
          runAt: new Date(Date.now() + 3_600_000),
          dispatchAfter: new Date(Date.now() + 3_600_000),
        },
      );
      const oldDeliveryId = job.deliveryId;
      await db.transaction(async (tx) => {
        await tx
          .update(jobs)
          .set({
            ...nextDelivery(),
            runAt: sql`now()`,
            dispatchAfter: sql`now()`,
          })
          .where(eq(jobs.id, job.id));
        await tx
          .update(publishRecords)
          .set({
            scheduledAt: sql`now()`,
            quotaDate: sql`(now() at time zone 'UTC')::date`,
          })
          .where(eq(publishRecords.id, recordId));
      });
      await startWorker();
      await waitForJob(job.id, jobState.succeeded);
      expect(calls.filter((call) => call.includes("video/init"))).toHaveLength(
        1,
      );
      await expect(
        client.workflow
          .getHandle(workflowIdFor(job.id, oldDeliveryId))
          .describe(),
      ).rejects.toThrow();
    } finally {
      vi.unstubAllGlobals();
      if (!stop) await startWorker();
    }
  });

  it("cancels a future publish while the worker is stopped without starting a workflow", async () => {
    await stopWorker();
    const mediaId = await createMedia("cancel-stopped-media");
    const recordId = await createPublishRecord(
      "cancel-stopped-record",
      "tiktok",
      {
        mediaFileId: mediaId,
        scheduledAt: new Date(Date.now() + 3_600_000),
      },
    );
    const { calls } = stubTikTokPublish();
    try {
      const job = await insertJob(
        "cancel-stopped-job",
        jobType.publish_video,
        { publishRecordId: recordId, userId: id("user") },
        {
          dedupeKey: `publish:${recordId}`,
          maxAttempts: 1,
          runAt: new Date(Date.now() + 3_600_000),
          dispatchAfter: new Date(Date.now() + 3_600_000),
        },
      );
      await db.transaction(async (tx) => {
        await tx
          .update(jobs)
          .set({ status: jobState.cancelled })
          .where(eq(jobs.id, job.id));
        await tx
          .update(publishRecords)
          .set({ status: publication.cancelled })
          .where(eq(publishRecords.id, recordId));
      });
      await startWorker();
      await sleep(1500);
      expect(calls).toEqual([]);
      expect((await jobRow(job.id)).status).toBe(jobState.cancelled);
      await expect(
        client.workflow
          .getHandle(workflowIdFor(job.id, job.deliveryId))
          .describe(),
      ).rejects.toThrow();
    } finally {
      vi.unstubAllGlobals();
      if (!stop) await startWorker();
    }
  });

  it("starts a due queued job after the worker restarts across runAt", async () => {
    await stopWorker();
    const mediaId = await createMedia("restart-due-media");
    const recordId = await createPublishRecord("restart-due-record", "tiktok", {
      mediaFileId: mediaId,
    });
    const { calls } = stubTikTokPublish();
    try {
      const job = await insertJob(
        "restart-due-job",
        jobType.publish_video,
        { publishRecordId: recordId, userId: id("user") },
        {
          dedupeKey: `publish:${recordId}`,
          maxAttempts: 1,
          runAt: new Date(Date.now() - 1000),
          dispatchAfter: new Date(Date.now() - 1000),
        },
      );
      await sleep(500);
      expect((await jobRow(job.id)).status).toBe(jobState.queued);
      await startWorker();
      await waitForJob(job.id, jobState.succeeded);
      expect(calls.filter((call) => call.includes("video/init"))).toHaveLength(
        1,
      );
    } finally {
      vi.unstubAllGlobals();
      if (!stop) await startWorker();
    }
  });

  it("reconciles an expired lease before the submission boundary into failed without resubmitting", async () => {
    const mediaId = await createMedia("pre-boundary-media");
    const recordId = await createPublishRecord(
      "pre-boundary-record",
      "tiktok",
      {
        mediaFileId: mediaId,
        status: publication.queued,
      },
    );
    const jobId = id("pre-boundary-job");
    const deliveryId = randomUUID();
    await db.insert(jobs).values({
      id: jobId,
      type: jobType.publish_video,
      status: jobState.running,
      attempts: 1,
      maxAttempts: 1,
      lockedBy: "dead-worker",
      lockedAt: new Date(Date.now() - 120_000),
      lockedUntil: new Date(Date.now() - 60_000),
      deliveryId,
      payload: { publishRecordId: recordId, userId: id("user") },
    });
    expect(
      await reconcileJob(db, {
        jobId,
        deliveryId,
        type: jobType.publish_video,
      }),
    ).toEqual({ status: "reconciled" });
    const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    expect(job.status).toBe(jobState.failed);
    const [record] = await db
      .select()
      .from(publishRecords)
      .where(eq(publishRecords.id, recordId));
    expect(record).toMatchObject({
      status: publication.failed,
      errorCode: WORKER_FAILURE_CODES.PUBLISH_ATTEMPTS_EXHAUSTED,
    });
  });

  it("reconciles an expired poll lease into a new delivery and manual_review after five failures", async () => {
    const recordId = await createPublishRecord("poll-crash-record", "tiktok", {
      status: publication.platform_accepted,
      platformPostId: "publish-id",
    });
    const jobId = id("poll-crash-job");
    const deliveryId = randomUUID();
    await db.insert(jobs).values({
      id: jobId,
      type: jobType.poll_publish_status,
      status: jobState.running,
      attempts: 1,
      maxAttempts: 90,
      lockedBy: "dead-worker",
      lockedAt: new Date(Date.now() - 120_000),
      lockedUntil: new Date(Date.now() - 60_000),
      deliveryId,
      payload: {
        publishRecordId: recordId,
        userId: id("user"),
        pollFailures: 0,
      },
    });
    expect(
      await reconcileJob(db, {
        jobId,
        deliveryId,
        type: jobType.poll_publish_status,
      }),
    ).toEqual({ status: "reconciled" });
    let current = (await db.select().from(jobs).where(eq(jobs.id, jobId)))[0];
    expect(current.status).toBe(jobState.queued);
    expect(current.deliveryId).not.toBe(deliveryId);
    expect(current.payload).toMatchObject({ pollFailures: 1 });
    for (let attempt = 2; attempt <= 5; attempt++) {
      await db
        .update(jobs)
        .set({
          status: jobState.running,
          attempts: attempt,
          lockedBy: "dead-worker",
          lockedAt: new Date(Date.now() - 120_000),
          lockedUntil: new Date(Date.now() - 60_000),
        })
        .where(eq(jobs.id, jobId));
      expect(
        await reconcileJob(db, {
          jobId,
          deliveryId: current.deliveryId,
          type: jobType.poll_publish_status,
        }),
      ).toEqual({ status: "reconciled" });
      current = (await db.select().from(jobs).where(eq(jobs.id, jobId)))[0];
      if (attempt < 5) {
        expect(current.status).toBe(jobState.queued);
        expect(current.payload).toMatchObject({ pollFailures: attempt });
      }
    }
    expect(current.status).toBe(jobState.failed);
    const [record] = await db
      .select()
      .from(publishRecords)
      .where(eq(publishRecords.id, recordId));
    expect(record).toMatchObject({
      status: publication.manual_review,
      errorCode: WORKER_FAILURE_CODES.PUBLICATION_RESULT_UNKNOWN,
    });
  });

  it("reconciles an expired cleanup lease into a new delivery and records the failure metric", async () => {
    const fileId = await createMedia("cleanup-crash-media", {
      status: media.deleting,
      cleanupAccountingGeneration: 0n,
    });
    const jobId = id("cleanup-crash-job");
    const deliveryId = randomUUID();
    await db.insert(jobs).values({
      id: jobId,
      type: jobType.cleanup_object,
      status: jobState.running,
      attempts: 1,
      maxAttempts: 3,
      lockedBy: "dead-worker",
      lockedAt: new Date(Date.now() - 120_000),
      lockedUntil: new Date(Date.now() - 60_000),
      deliveryId,
      dedupeKey: `cleanup:${fileId}`,
      payload: { mediaFileId: fileId, userId: id("user") },
    });
    expect(
      await reconcileJob(db, {
        jobId,
        deliveryId,
        type: jobType.cleanup_object,
      }),
    ).toEqual({ status: "reconciled" });
    const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    expect(job.status).toBe(jobState.queued);
    expect(job.deliveryId).not.toBe(deliveryId);
    expect(job.payload).toMatchObject({ mediaFileId: fileId });
    const [file] = await db
      .select()
      .from(mediaFiles)
      .where(eq(mediaFiles.id, fileId));
    expect(file.status).toBe(media.deleting);
    const metrics = await db
      .select()
      .from(adminMetricEvents)
      .where(
        and(
          eq(adminMetricEvents.metric, "cleanup_result"),
          eq(adminMetricEvents.eventKey, `${jobId}:1`),
        ),
      );
    expect(metrics).toHaveLength(1);
    await db
      .update(jobs)
      .set({
        runAt: sql`now() + interval '1 hour'`,
        dispatchAfter: sql`now() + interval '1 hour'`,
      })
      .where(eq(jobs.id, jobId));
  });

  it("retries the same workflow id after a dispatcher crash without duplicating execution", async () => {
    await stopWorker();
    const mediaId = await createMedia("dispatch-crash-media");
    const recordId = await createPublishRecord(
      "dispatch-crash-record",
      "tiktok",
      { mediaFileId: mediaId },
    );
    const { calls } = stubTikTokPublish();
    try {
      const job = await insertJob(
        "dispatch-crash-job",
        jobType.publish_video,
        { publishRecordId: recordId, userId: id("user") },
        { dedupeKey: `publish:${recordId}`, maxAttempts: 1 },
      );
      await client.workflow.start(
        jobWorkflowNames.publish_video,
        workflowStartOptions({
          id: job.id,
          type: jobType.publish_video,
          deliveryId: job.deliveryId,
        }),
      );
      await sleep(500);
      const [queued] = await db.select().from(jobs).where(eq(jobs.id, job.id));
      expect(queued.status).toBe(jobState.queued);
      expect(queued.dispatchedAt).toBeNull();
      const result = await dispatchTemporal(db, client, logger);
      expect(result.started).toBeGreaterThanOrEqual(1);
      await startWorker();
      await waitForJob(job.id, jobState.succeeded);
      expect(calls.filter((call) => call.includes("video/init"))).toHaveLength(
        1,
      );
    } finally {
      vi.unstubAllGlobals();
      if (!stop) await startWorker();
    }
  });

  it("lets only one of two concurrent dispatchers claim a due row", async () => {
    await stopWorker();
    const mediaId = await createMedia("multi-dispatch-media");
    const recordId = await createPublishRecord(
      "multi-dispatch-record",
      "tiktok",
      { mediaFileId: mediaId },
    );
    const { calls } = stubTikTokPublish();
    try {
      const job = await insertJob(
        "multi-dispatch-job",
        jobType.publish_video,
        { publishRecordId: recordId, userId: id("user") },
        { dedupeKey: `publish:${recordId}`, maxAttempts: 1 },
      );
      const [first, second] = await Promise.all([
        dispatchTemporal(db, client, logger),
        dispatchTemporal(db, client, logger),
      ]);
      expect(first.selected + second.selected).toBe(1);
      await startWorker();
      await waitForJob(job.id, jobState.succeeded);
      expect(calls.filter((call) => call.includes("video/init"))).toHaveLength(
        1,
      );
    } finally {
      vi.unstubAllGlobals();
      if (!stop) await startWorker();
    }
  });

  it("writes running and stopped heartbeats and retains the worker identity", async () => {
    await stopWorker();
    const stopSignal = new AbortController();
    const identity = randomUUID();
    const service = runWorker(db, env, logger, stopSignal.signal, identity);
    try {
      await expect
        .poll(
          async () =>
            (
              await db
                .select()
                .from(workerHeartbeats)
                .where(
                  and(
                    eq(workerHeartbeats.workerId, identity),
                    sql`${workerHeartbeats.lastHeartbeatAt} > now() - interval '90 seconds'`,
                  ),
                )
            )[0]?.status,
        )
        .toBe(workerState.running);
    } finally {
      stopSignal.abort();
    }
    await Promise.race([
      service,
      sleep(10_000, undefined, { ref: false }).then(() => {
        throw new Error("Worker did not stop");
      }),
    ]);
    const [heartbeat] = await db
      .select()
      .from(workerHeartbeats)
      .where(eq(workerHeartbeats.workerId, identity));
    expect(heartbeat.status).toBe(workerState.stopped);
    expect(heartbeat.metadata.process).toMatchObject({
      averageCpuCores: expect.any(Number),
      rssBytes: expect.any(Number),
    });
    await startWorker();
  });
});
