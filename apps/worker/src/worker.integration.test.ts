import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import {
  adminAlertEvents,
  adminAlertSubscriptions,
  adminAuditLogs,
  createDb,
  jobState,
  jobs,
  jobType,
  mediaFiles,
  noOpenPublications,
  platformRequests,
  publishRecords,
  quotaTiers,
  socialAccounts,
  storageNodes,
  users,
  videoPerformanceSnapshots,
  youtubeDailyReports,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  coverStatusSchema,
  mediaFileStatusSchema,
  platformEndpointSchema,
  platformOutcomeSchema,
  platformSchema,
  publishStatusSchema,
  shiftDay,
  socialAccountStatusSchema,
  uploadScopes,
  utcDay,
  WORKER_FAILURE_CODES,
  youtubeAnalyticsScope,
} from "@tikhub/shared";
import { encryptSecret, parseWorkerEnv, zonedDay } from "@tikhub/shared/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { accountHistoryTests } from "./account-history-cases.js";
import { syncAccount } from "./accounts.js";
import { hourlyViewsTests } from "./hourly-views-cases.js";
import { inspectMedia } from "./inspect-media.js";
import { failJob, recoverLeases } from "./job-registry.js";
import { maintain, pruneAdminLogs, readScheduler } from "./maintenance.js";
import { publicationCompletionCases } from "./publication-completion-cases.js";
import { publishBudgetCases } from "./publish-budget-cases.js";
import { claim } from "./queue.js";
import { retentionCleanupCase } from "./retention-cleanup-cases.js";
import { cleanupObject } from "./storage.js";
import { collectAccountVideos, persistFailedVideos } from "./video-insights.js";
import { setYoutubeCover } from "./youtube-cover.js";

const databaseUrl = process.env.TIKHUB_WORKER_TEST_DATABASE_URL;
const master = "82".repeat(32);
const media = mediaFileStatusSchema.enum;
const publication = publishStatusSchema.enum;

describe.runIf(Boolean(databaseUrl))("Worker with PostgreSQL and S3", () => {
  const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
  const prefix = randomUUID();
  const id = (name: string) => `${prefix}-${name}`;
  const deletes: string[] = [];
  let clip: Buffer | undefined;
  let cover: Buffer | undefined;
  let rejectCover = false;
  const endpoint = createServer(async (request, response) => {
    if (request.method === "GET" && clip) {
      const parts = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? "");
      if (!parts) return response.writeHead(416).end();
      const bytes = clip.subarray(Number(parts[1]), Number(parts[2]) + 1);
      return response
        .writeHead(206, {
          "Content-Range": `bytes ${parts[1]}-${parts[2]}/${clip.length}`,
          "Content-Length": bytes.length,
        })
        .end(bytes);
    }
    if (request.method === "PUT") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      cover = Buffer.concat(chunks);
      if (rejectCover) return response.writeHead(503).end();
      return response.writeHead(200).end();
    }
    if (request.method === "DELETE") {
      const url = new URL(request.url ?? "/", "http://localhost");
      deletes.push(url.searchParams.get("uploadId") ?? url.pathname);
      if (
        url.pathname.endsWith(id("retention.mp4")) &&
        deletes.filter((key) => key === url.pathname).length === 1
      )
        return response.writeHead(403).end();
      response.writeHead(204).end();
    } else response.writeHead(405).end();
  });
  const env = parseWorkerEnv({
    DATABASE_URL: databaseUrl ?? "postgres://localhost/tikhub_unused",
    ENCRYPTION_MASTER_KEY: master,
    NODE_ENV: "test",
  });
  beforeAll(async () => {
    endpoint.listen(0, "127.0.0.1");
    await once(endpoint, "listening");
    const address = endpoint.address();
    if (!address || typeof address === "string")
      throw new Error("Missing S3 test endpoint");
    const [tier] = await db
      .select({ id: quotaTiers.id })
      .from(quotaTiers)
      .where(eq(quotaTiers.isDefault, true));
    await db.insert(users).values({
      id: id("user"),
      name: "Worker test",
      email: `${prefix}@example.test`,
      tierId: tier.id,
    });
    await db.insert(socialAccounts).values({
      id: id("account"),
      userId: id("user"),
      platform: platformSchema.enum.tiktok,
      platformAccountId: id("external"),
      username: "worker",
      displayName: "Worker",
      accessTokenEncrypted: encryptSecret("local-fixture", master),
    });
    await db.insert(storageNodes).values({
      id: id("node"),
      name: id("node"),
      ...r2Fixture(`http://127.0.0.1:${address.port}`, "video-fixture"),
      accessKeyEncrypted: encryptSecret("local-key", master),
      secretKeyEncrypted: encryptSecret("local-secret", master),
    });
    await db.insert(mediaFiles).values({
      id: id("file"),
      userId: id("user"),
      storageNodeId: id("node"),
      objectKey: id("video.mp4"),
      multipartId: "expired-upload",
      thumbnailKey: id("video.jpg"),
      thumbnailSizeBytes: 3n,
      originalFilename: "video.mp4",
      mimeType: "video/mp4",
      sizeBytes: 4n,
      status: media.pending_upload,
      expiresAt: new Date(Date.now() - 1000),
    });
  });
  afterAll(async () => {
    endpoint.close();
    if (databaseUrl) await db.$client.end();
  });

  it("prunes logs globally in batches and continues pressure down to five percent", async () => {
    const owner = id("user");
    const old = new Date(Date.now() - 10 * 86400000);
    const recent = new Date();
    const stale = new Date(Date.now() - 31 * 86400000);
    const alertType = "worker_offline";
    await db.insert(adminAlertSubscriptions).values({
      adminUserId: owner,
      alertType,
      threshold: { seconds: 180 },
      cooldownSeconds: 60,
    });
    const event = {
      adminUserId: owner,
      alertType,
      subjectKey: owner,
      triggeredAt: old,
      observedValue: 200n,
      thresholdSnapshot: { seconds: 180 },
      deliveryStatus: "suppressed",
    } as const;
    await db.insert(adminAlertEvents).values([
      ...Array.from({ length: 1000 }, (_, n) => ({
        ...event,
        id: id(`old-${n}`),
        resolvedAt: old,
      })),
      {
        ...event,
        id: id("open"),
        triggeredAt: recent,
        resolvedAt: null,
      },
      {
        ...event,
        id: id("stale"),
        subjectKey: id("other-worker"),
        triggeredAt: stale,
        resolvedAt: null,
      },
      { ...event, id: id("recent"), triggeredAt: recent, resolvedAt: recent },
    ]);
    const audit = {
      actorUserId: owner,
      actionType: "update_site_settings",
      targetType: "setting",
      changeSummary: {},
    } as const;
    await db.insert(adminAuditLogs).values([
      ...Array.from({ length: 1001 }, (_, n) => ({
        ...audit,
        id: id(`audit-${n}`),
        createdAt: old,
      })),
      { ...audit, id: id("new"), createdAt: recent },
    ]);
    const tasks = [
      jobState.failed,
      jobState.succeeded,
      jobState.cancelled,
      jobState.queued,
      jobState.running,
    ].map((status) => ({
      id: id(`retention-${status}`),
      status,
      type: jobType.sync_account,
      payload: {},
      updatedAt: old,
    }));
    await db.insert(jobs).values(tasks);
    for (const deletedLogs of [1000, 1000, 5, 0])
      expect(await pruneAdminLogs(db)).toEqual({ deletedLogs });
    expect(
      await db
        .select({ id: adminAlertEvents.id })
        .from(adminAlertEvents)
        .where(eq(adminAlertEvents.adminUserId, owner))
        .orderBy(adminAlertEvents.id),
    ).toEqual([{ id: id("open") }, { id: id("recent") }]);
    expect(
      await db
        .select({ id: adminAuditLogs.id })
        .from(adminAuditLogs)
        .where(eq(adminAuditLogs.actorUserId, owner)),
    ).toEqual([{ id: id("new") }]);

    // Scale thresholds to the fixture so a second batch must continue below 100%.
    await db.execute(sql`
      insert into admin_alert_events (id,admin_user_id,alert_type,subject_key,observed_value,threshold_snapshot,delivery_status,triggered_at,resolved_at)
      select ${owner}::text || '-pressure-' || n,${owner},'worker_offline','worker',200,'{}','suppressed',now()-interval '1 hour',now()-interval '1 hour'
      from generate_series(1,2000) n
    `);
    await db.execute(sql`
      insert into admin_audit_logs (id,actor_user_id,action_type,target_type,change_summary,created_at)
      select ${owner}::text || '-pressure-' || n,${owner},'update_site_settings','setting','{}',now()-interval '1 hour'
      from generate_series(1,2000) n
    `);
    async function usage() {
      const {
        rows: [row],
      } = await db.execute(sql`
        select (select sum(pg_column_size(t)) from admin_alert_events t) as alerts,
               (select sum(pg_column_size(t)) from admin_audit_logs t) as audits
      `);
      return Number(row.alerts) + Number(row.audits);
    }
    const limit = await usage();
    for (let i = 0; i < 3; i++)
      expect((await pruneAdminLogs(db, limit)).deletedLogs).toBe(1000);
    expect((await pruneAdminLogs(db, limit)).deletedLogs).toBeGreaterThan(0);
    const remaining = await usage();
    expect(remaining).toBeLessThanOrEqual(limit * 0.05);
    expect(remaining).toBeGreaterThan(limit * 0.049);
    const fixture = inArray(
      jobs.id,
      tasks.map((task) => task.id),
    );
    const survivors = await db
      .select({ status: jobs.status })
      .from(jobs)
      .where(fixture);
    expect(survivors.map((row) => row.status).sort()).toEqual([
      jobState.queued,
      jobState.running,
    ]);
    await db.delete(jobs).where(fixture);
    expect((await pruneAdminLogs(db, limit)).deletedLogs).toBe(0);
    expect(
      await db
        .select({ id: adminAlertEvents.id })
        .from(adminAlertEvents)
        .where(inArray(adminAlertEvents.id, [id("open"), id("recent")])),
    ).toHaveLength(2);
    expect(
      await db
        .select({ id: adminAuditLogs.id })
        .from(adminAuditLogs)
        .where(eq(adminAuditLogs.id, id("new"))),
    ).toHaveLength(1);
  });
  it("uses SKIP LOCKED and grants each job to one claimant", async () => {
    const ids = Array.from({ length: 6 }, (_, index) => id(`claim-${index}`));
    await db.insert(jobs).values(
      ids.map((jobId) => ({
        id: jobId,
        type: jobType.sync_account,
        payload: {},
      })),
    );
    const [a, b] = await Promise.all([
      claim(db, id("a"), [jobType.sync_account], 3),
      claim(db, id("b"), [jobType.sync_account], 3),
    ]);
    expect(a).toHaveLength(3);
    expect(b).toHaveLength(3);
    expect(new Set([...a, ...b].map((job) => job.id))).toEqual(new Set(ids));
    expect(
      [...a, ...b].every(
        (job) =>
          job.attempts === 1 &&
          job.status === jobState.running &&
          job.lockedUntil,
      ),
    ).toBe(true);
    await db.delete(jobs).where(inArray(jobs.id, ids));
  });

  it("identifies which expired leases can be retried", async () => {
    await db.insert(publishRecords).values({
      id: id("publish"),
      userId: id("user"),
      socialAccountId: id("account"),
      mediaFileId: id("file"),
      platform: platformSchema.enum.tiktok,
      title: "Lease test",
      status: publication.running,
      scheduledAt: new Date(),
      quotaDate: new Date().toISOString().slice(0, 10),
    });
    const types = [
      jobType.sync_account,
      jobType.cleanup_object,
      jobType.poll_publish_status,
      jobType.publish_video,
    ];
    await db.insert(jobs).values(
      types.map((type) => ({
        id: id(type),
        type,
        status: jobState.running,
        attempts: 1,
        lockedUntil: new Date(Date.now() - 60_000),
        payload:
          type === jobType.publish_video
            ? { publishRecordId: id("publish") }
            : {},
      })),
    );
    const recovered = await Promise.all([recoverLeases(db), recoverLeases(db)]);
    expect(recovered[0] + recovered[1]).toBe(4);
    expect(await recoverLeases(db)).toBe(0);
    const rows = await db
      .select()
      .from(jobs)
      .where(inArray(jobs.id, types.map(id)));
    for (const row of rows) {
      expect(row.status).toBe(
        row.type === jobType.publish_video ? jobState.failed : jobState.queued,
      );
      expect(row.lockedUntil).toBeNull();
    }
    const [record] = await db
      .select()
      .from(publishRecords)
      .where(eq(publishRecords.id, id("publish")));
    expect(record.status).toBe(publication.manual_review);
    await db.delete(jobs).where(inArray(jobs.id, types.map(id)));
    await db.delete(publishRecords).where(eq(publishRecords.id, id("publish")));
  });

  it("expires platform requests older than three days", async () => {
    const today = utcDay();
    const rows = [-4, -2].map((days) => ({
      id: id(String(days)),
      platform: platformSchema.enum.tiktok,
      endpoint: platformEndpointSchema.enum.identity,
      outcome: platformOutcomeSchema.enum.success,
      elapsedMs: 0,
      occurredAt: new Date(shiftDay(today, days)),
    }));
    await db.insert(platformRequests).values(rows);
    await maintain(db, await readScheduler(db, env));
    const remaining = await db
      .select({ id: platformRequests.id })
      .from(platformRequests)
      .where(
        inArray(
          platformRequests.id,
          rows.map((r) => r.id),
        ),
      );
    expect(remaining).toEqual([{ id: rows[1].id }]);
  });
  it("aborts expired parts and deletes the objects before releasing quota", async () => {
    const settings = await readScheduler(db, env);
    await Promise.all([maintain(db, settings), maintain(db, settings)]);
    const [queued] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.dedupeKey, `cleanup:${id("file")}`));
    expect(queued.status).toBe(jobState.queued);
    const [job] = await claim(db, id("cleanup"), [jobType.cleanup_object], 1);
    expect(job.id).toBe(queued.id);
    await cleanupObject(db, job, master, new AbortController().signal);
    const [file] = await db
      .select()
      .from(mediaFiles)
      .where(eq(mediaFiles.id, id("file")));
    expect(file).toMatchObject({
      status: media.deleted,
      thumbnailKey: null,
      thumbnailSizeBytes: null,
    });
    expect(deletes).toEqual([
      "expired-upload",
      `/video-fixture/${id("video.jpg")}`,
      `/video-fixture/${id("video.mp4")}`,
    ]);
    const [node] = await db
      .select()
      .from(storageNodes)
      .where(eq(storageNodes.id, id("node")));
    expect(node.usedBytes).toBe(0n);
  });

  retentionCleanupCase(db, id, master, env, deletes);

  it("records failures for each distinct video across page boundaries without duplicating retries", async () => {
    const [account] = await db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.id, id("account")));
    const at = new Date();
    const records = Array.from({ length: 502 }, (_, index) => ({
      id: id(`record-${index}`),
      userId: account.userId,
      mediaFileId: id("file"),
      socialAccountId: account.id,
      platform: account.platform,
      status: publication.published,
      platformPostId: id(`post-${index % 501}`),
      scheduledAt: at,
      publishedAt: at,
      quotaDate: at.toISOString().slice(0, 10),
    }));
    await db.insert(publishRecords).values(records);
    const sizes: number[] = [];
    for await (const page of collectAccountVideos(
      db,
      { ...account, grantedScopes: [] },
      "fixture",
      new AbortController().signal,
    ))
      sizes.push(page.samples.size);
    expect(sizes).toEqual([500, 1]);
    for (let i = 0; i < 2; i++)
      await db.transaction((tx) => persistFailedVideos(tx, account, at));
    const snapshots = await db
      .select()
      .from(videoPerformanceSnapshots)
      .where(eq(videoPerformanceSnapshots.socialAccountId, account.id));
    expect(snapshots).toHaveLength(501);
    expect(
      snapshots.every((row) => row.viewCount === null && row.publishRecordId),
    ).toBe(true);
  });

  it.runIf(
    ["ffmpeg", "ffprobe"].every(
      (name) => spawnSync(name, ["-version"]).status === 0,
    ),
  )(
    "generates a missing cover once and keeps node usage consistent on retries",
    async () => {
      clip = execFileSync("ffmpeg", [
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
      const fileId = id("probe");
      const size = BigInt(clip.length);
      await db
        .update(storageNodes)
        .set({ usedBytes: size })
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
      for (let i = 0; i < 2; i++) {
        await db.insert(jobs).values({
          id: id(`probe-job${i}`),
          type: jobType.inspect_media,
          payload: { userId: id("user"), mediaFileId: fileId },
        });
        const [job] = await claim(
          db,
          id("probe-worker"),
          [jobType.inspect_media],
          1,
        );
        if (i === 0) {
          rejectCover = true;
          try {
            await expect(
              inspectMedia(db, job, master, new AbortController().signal),
            ).rejects.toThrow();
          } finally {
            rejectCover = false;
          }
          const [pending] = await db
            .select()
            .from(mediaFiles)
            .where(eq(mediaFiles.id, fileId));
          expect(pending.thumbnailPending).toBe(true);
        }
        await inspectMedia(db, job, master, new AbortController().signal);
        const [result] = await db
          .select()
          .from(mediaFiles)
          .where(eq(mediaFiles.id, fileId));
        expect(result).toMatchObject({
          width: 320,
          height: 240,
          durationSeconds: 1,
          videoCodec: "mpeg4",
          thumbnailPending: false,
          thumbnailKey: `${fileId}.generated.jpg`,
        });
        expect(cover?.subarray(0, 2)).toEqual(Buffer.from([255, 216]));
        const [node] = await db
          .select()
          .from(storageNodes)
          .where(eq(storageNodes.id, id("node")));
        expect(node.usedBytes).toBe(size + BigInt(cover?.length ?? 0));
      }
    },
  );

  it("resumes a TikTok history scan without skipping the newest page or duplicating a post", async () => {
    const socialAccountId = id("tiktok-history");
    await db.insert(socialAccounts).values({
      id: socialAccountId,
      userId: id("user"),
      platform: platformSchema.enum.tiktok,
      platformAccountId: "open",
      username: "local",
      displayName: "local",
      grantedScopes: ["user.info.basic", "video.list"],
      videoCursor: "400",
      accessTokenEncrypted: encryptSecret("local-fixture", master),
    });
    await db.insert(jobs).values({
      id: id("tiktok-history-job"),
      type: jobType.sync_account,
      payload: { socialAccountId },
    });
    const [job] = await claim(
      db,
      id("history-worker"),
      [jobType.sync_account],
      1,
    );
    const cursors: number[] = [];
    const get = vi.fn(async (url: URL | string, init: RequestInit) => {
      if (String(url).includes("user/info"))
        return Response.json({
          data: { user: { open_id: "open", display_name: "account" } },
          error: { code: "ok" },
        });
      const cursor = JSON.parse(String(init.body)).cursor ?? 0;
      cursors.push(cursor);
      return Response.json({
        error: { code: "ok" },
        data: {
          has_more: true,
          cursor: cursor ? cursor - 10 : 500,
          videos: [{ id: "123", share_count: cursors.length, view_count: 0 }],
        },
      });
    });
    vi.stubGlobal("fetch", get);
    try {
      await syncAccount(db, job, master, new AbortController().signal);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(cursors).toEqual([0, 400, 390, 380, 370]);
    const [saved] = await db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.id, socialAccountId));
    expect(saved.videoCursor).toBe("360");
    const rows = await db
      .select()
      .from(videoPerformanceSnapshots)
      .where(eq(videoPerformanceSnapshots.socialAccountId, socialAccountId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      shareCount: 5n,
      viewCount: 0n,
      publishRecordId: null,
    });
  });

  publicationCompletionCases(db, id, master);
  publishBudgetCases(db, id, master);
  accountHistoryTests(db, id, master, env);
  hourlyViewsTests(db, id, master, env);
  it("retries only the pinned thumbnail and keeps the accepted video on final refusal", async () => {
    const userId = id("user"),
      accountId = id("cover-channel"),
      coverFileId = randomUUID();
    const platform = platformSchema.enum.youtube;
    await db.insert(socialAccounts).values({
      id: accountId,
      userId,
      platform,
      platformAccountId: accountId,
      username: "cover",
      displayName: "cover",
      grantedScopes: [uploadScopes.youtube],
      accessTokenEncrypted: encryptSecret("local-fixture", master),
    });
    clip = Buffer.from(
      "ffd8ffc0000b080001000201011100ffda0008010100003f0001ffd9",
      "hex",
    );
    await db.insert(mediaFiles).values({
      id: coverFileId,
      userId,
      storageNodeId: id("node"),
      coverForId: id("file"),
      objectKey: coverFileId,
      originalFilename: "thumb.jpg",
      mimeType: "image/jpeg",
      sizeBytes: BigInt(clip.length),
      status: media.ready,
    });
    const send = vi
      .fn(
        async (_url: URL, _init: RequestInit) =>
          new Response(null, { status: 403 }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", send);
    const cleanupCandidates = () =>
      db.transaction((tx) =>
        tx
          .select({ id: mediaFiles.id })
          .from(mediaFiles)
          .where(and(eq(mediaFiles.id, coverFileId), noOpenPublications(tx))),
      );
    try {
      for (const postId of ["retry", "refusal"]) {
        const publishRecordId = id(postId);
        await db.insert(publishRecords).values({
          id: publishRecordId,
          userId,
          mediaFileId: id("file"),
          socialAccountId: accountId,
          platform,
          status: publication.platform_accepted,
          platformPostId: postId,
          coverStatus: coverStatusSchema.enum.pending,
          scheduledAt: new Date(),
          quotaDate: new Date().toISOString().slice(0, 10),
          platformParams: {
            youtube: {
              categoryId: "22",
              visibility: "public",
              madeForKids: false,
              coverFileId,
            },
          },
        });
        expect(await cleanupCandidates()).toEqual([]);
        const type = jobType.set_youtube_cover;
        const maxAttempts = postId === "retry" ? 2 : 1;
        await db.insert(jobs).values({
          id: id(`job-${postId}`),
          type,
          maxAttempts,
          payload: { userId, publishRecordId, postId },
        });
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          const [job] = await claim(db, id("thumbnail-worker"), [type], 1);
          const outcome = setYoutubeCover(
            db,
            job,
            master,
            new AbortController().signal,
          );
          if (attempt === 1) {
            await expect(outcome).rejects.toThrow();
            await db.transaction((tx) =>
              failJob(tx, job, "THUMBNAIL_REJECTED"),
            );
            await db
              .update(jobs)
              .set({ runAt: new Date(0) })
              .where(eq(jobs.id, job.id));
          } else await outcome;
        }
        expect(await cleanupCandidates()).toEqual([{ id: coverFileId }]);
        const [record] = await db
          .select()
          .from(publishRecords)
          .where(eq(publishRecords.id, publishRecordId));
        expect(record).toMatchObject({
          status: publication.platform_accepted,
          platformPostId: postId,
          coverStatus:
            postId === "retry"
              ? coverStatusSchema.enum.applied
              : coverStatusSchema.enum.failed,
        });
      }
      expect(
        send.mock.calls.map(([url]) => [
          url.pathname,
          url.searchParams.get("videoId"),
        ]),
      ).toEqual(
        ["retry", "retry", "refusal"].map((id) => [
          "/upload/youtube/v3/thumbnails/set",
          id,
        ]),
      );
    } finally {
      vi.unstubAllGlobals();
      clip = undefined;
    }
  });

  it("syncs a YouTube upload and keeps its Pacific daily report separate from the cumulative sample", async () => {
    const accountId = id("channel");
    await db.insert(socialAccounts).values({
      id: accountId,
      userId: id("user"),
      platform: platformSchema.enum.youtube,
      platformAccountId: "channel",
      username: "channel",
      displayName: "channel",
      grantedScopes: [youtubeAnalyticsScope],
      accessTokenEncrypted: encryptSecret("local-fixture", master),
    });
    const day = shiftDay(zonedDay(new Date(), "America/Los_Angeles"), -1);
    const get = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          items: [
            {
              id: "channel",
              snippet: { title: "channel" },
              contentDetails: { relatedPlaylists: { uploads: "uploads" } },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ items: [{ contentDetails: { videoId: "video" } }] }),
      )
      .mockResolvedValueOnce(
        Response.json({
          items: [
            {
              id: "video",
              snippet: {
                channelId: "channel",
                title: "external",
                description: "desc",
                thumbnails: { high: { url: "https://i.ytimg.com/test.jpg" } },
              },
              contentDetails: { duration: "PT1H2M3S" },
              status: { privacyStatus: "public" },
              statistics: { viewCount: "120" },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          columnHeaders: [
            "day",
            "views",
            "estimatedMinutesWatched",
            "subscribersGained",
            "subscribersLost",
            "likes",
            "comments",
            "shares",
          ].map((name) => ({ name })),
          rows: [[day, 5, 3, 1, 0, 0, 0, 0]],
        }),
      );
    await db.insert(jobs).values({
      id: id("channel-job"),
      type: jobType.sync_account,
      payload: { socialAccountId: accountId },
    });
    const [job] = await claim(
      db,
      id("channel-worker"),
      [jobType.sync_account],
      1,
    );
    vi.stubGlobal("fetch", get);
    try {
      await syncAccount(db, job, master, new AbortController().signal);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(get).toHaveBeenCalledTimes(4);
    const samples = await db
      .select()
      .from(platformRequests)
      .where(eq(platformRequests.socialAccountId, accountId));
    const endpoints = platformEndpointSchema.enum;
    expect(samples.map((row) => row.endpoint).sort()).toEqual(
      [
        endpoints.analytics,
        endpoints.identity,
        endpoints.video_list,
        endpoints.video_query,
      ].sort(),
    );
    const [video] = await db
      .select()
      .from(videoPerformanceSnapshots)
      .where(eq(videoPerformanceSnapshots.socialAccountId, accountId));
    expect(video).toMatchObject({
      viewCount: 120n,
      platformTitle: "external",
      platformDetails: {
        description: "desc",
        coverUrl: "https://i.ytimg.com/test.jpg",
        durationSeconds: 3723,
        width: null,
        isAigc: null,
      },
      publishRecordId: null,
    });
    const [report] = await db
      .select()
      .from(youtubeDailyReports)
      .where(eq(youtubeDailyReports.socialAccountId, accountId));
    expect(report).toMatchObject({ views: 5, reportDate: day });
  });

  it("fails a YouTube sync when analytics is unavailable and retries idempotently", async () => {
    const accountId = id("channel-analytics");
    await db.insert(socialAccounts).values({
      id: accountId,
      userId: id("user"),
      platform: platformSchema.enum.youtube,
      platformAccountId: "channel-analytics",
      username: "channel-analytics",
      displayName: "channel-analytics",
      grantedScopes: [youtubeAnalyticsScope],
      accessTokenEncrypted: encryptSecret("local-fixture", master),
    });
    const day = shiftDay(zonedDay(new Date(), "America/Los_Angeles"), -1);
    const identity = () =>
      Response.json({
        items: [
          {
            id: "channel-analytics",
            snippet: { title: "channel-analytics" },
            contentDetails: { relatedPlaylists: { uploads: "uploads" } },
          },
        ],
      });
    const playlist = () =>
      Response.json({ items: [{ contentDetails: { videoId: "video" } }] });
    const videos = () =>
      Response.json({
        items: [
          {
            id: "video",
            snippet: {
              channelId: "channel-analytics",
              title: "external",
              description: "desc",
              thumbnails: { high: { url: "https://i.ytimg.com/test.jpg" } },
            },
            contentDetails: { duration: "PT1H2M3S" },
            status: { privacyStatus: "public" },
            statistics: { viewCount: "120" },
          },
        ],
      });
    const report = () =>
      Response.json({
        columnHeaders: [
          "day",
          "views",
          "estimatedMinutesWatched",
          "subscribersGained",
          "subscribersLost",
          "likes",
          "comments",
          "shares",
        ].map((name) => ({ name })),
        rows: [[day, 5, 3, 1, 0, 0, 0, 0]],
      });
    let analyticsCalls = 0;
    const get = vi.fn(async (input: URL | string | Request) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (
        url.hostname === "youtube.googleapis.com" ||
        url.hostname === "www.googleapis.com"
      ) {
        if (url.pathname === "/youtube/v3/channels") return identity();
        if (url.pathname === "/youtube/v3/playlistItems") return playlist();
        if (url.pathname === "/youtube/v3/videos") return videos();
      }
      if (
        url.hostname === "youtubeanalytics.googleapis.com" &&
        url.pathname === "/v2/reports"
      ) {
        analyticsCalls++;
        return analyticsCalls === 1
          ? Response.json(
              { error: { errors: [{ reason: "quotaExceeded" }] } },
              { status: 429 },
            )
          : report();
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", get);
    try {
      await db.insert(jobs).values({
        id: id("analytics-job"),
        type: jobType.sync_account,
        payload: { socialAccountId: accountId },
        maxAttempts: 3,
      });
      const [job] = await claim(
        db,
        id("analytics-worker"),
        [jobType.sync_account],
        1,
      );
      await expect(
        syncAccount(db, job, master, new AbortController().signal),
      ).rejects.toThrow();
      const [failed] = await db
        .select()
        .from(socialAccounts)
        .where(eq(socialAccounts.id, accountId));
      expect(failed).toMatchObject({
        lastSyncError: WORKER_FAILURE_CODES.PLATFORM_SYNC_FAILED,
        lastSyncedAt: null,
      });
      expect(failed.lastSyncFailedAt).not.toBeNull();
      const [failedJob] = await db
        .select()
        .from(jobs)
        .where(eq(jobs.id, job.id));
      expect(failedJob.status).toBe(jobState.running);
      expect(
        await db
          .select()
          .from(youtubeDailyReports)
          .where(eq(youtubeDailyReports.socialAccountId, accountId)),
      ).toEqual([]);
      expect(
        await db
          .select()
          .from(videoPerformanceSnapshots)
          .where(eq(videoPerformanceSnapshots.socialAccountId, accountId)),
      ).toHaveLength(1);

      await db.transaction((tx) =>
        failJob(tx, job, WORKER_FAILURE_CODES.TASK_EXECUTION_FAILED),
      );
      await db
        .update(jobs)
        .set({ runAt: new Date(0) })
        .where(eq(jobs.id, job.id));
      const [retry] = await claim(
        db,
        id("analytics-worker"),
        [jobType.sync_account],
        1,
      );
      expect(retry.attempts).toBe(2);
      await syncAccount(db, retry, master, new AbortController().signal);
      const [synced] = await db
        .select()
        .from(socialAccounts)
        .where(eq(socialAccounts.id, accountId));
      expect(synced.lastSyncError).toBeNull();
      expect(synced.lastSyncedAt).not.toBeNull();
      const [settled] = await db.select().from(jobs).where(eq(jobs.id, job.id));
      expect(settled.status).toBe(jobState.succeeded);
      const reports = await db
        .select()
        .from(youtubeDailyReports)
        .where(eq(youtubeDailyReports.socialAccountId, accountId));
      expect(reports).toHaveLength(1);
      expect(reports[0]).toMatchObject({ views: 5, reportDate: day });
      expect(
        await db
          .select()
          .from(videoPerformanceSnapshots)
          .where(eq(videoPerformanceSnapshots.socialAccountId, accountId)),
      ).toHaveLength(1);
      expect(analyticsCalls).toBe(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("requires reauthorization when YouTube analytics rejects the token", async () => {
    const accountId = id("channel-analytics-revoked");
    await db.insert(socialAccounts).values({
      id: accountId,
      userId: id("user"),
      platform: platformSchema.enum.youtube,
      platformAccountId: "channel-analytics-revoked",
      username: "channel-analytics-revoked",
      displayName: "channel-analytics-revoked",
      grantedScopes: [youtubeAnalyticsScope],
      accessTokenEncrypted: encryptSecret("local-fixture", master),
    });
    const get = vi.fn(async (input: URL | string | Request) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (
        url.hostname === "youtube.googleapis.com" ||
        url.hostname === "www.googleapis.com"
      ) {
        if (url.pathname === "/youtube/v3/channels")
          return Response.json({
            items: [
              {
                id: "channel-analytics-revoked",
                snippet: { title: "channel-analytics-revoked" },
                contentDetails: { relatedPlaylists: { uploads: "uploads" } },
              },
            ],
          });
        if (url.pathname === "/youtube/v3/playlistItems")
          return Response.json({ items: [] });
      }
      if (
        url.hostname === "youtubeanalytics.googleapis.com" &&
        url.pathname === "/v2/reports"
      )
        return Response.json(
          { error: { errors: [{ reason: "authError" }] } },
          { status: 401 },
        );
      throw new Error(`Unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", get);
    try {
      await db.insert(jobs).values({
        id: id("analytics-revoked-job"),
        type: jobType.sync_account,
        payload: { socialAccountId: accountId },
      });
      const [job] = await claim(
        db,
        id("analytics-worker"),
        [jobType.sync_account],
        1,
      );
      await syncAccount(db, job, master, new AbortController().signal);
      const [account] = await db
        .select()
        .from(socialAccounts)
        .where(eq(socialAccounts.id, accountId));
      expect(account).toMatchObject({
        status: socialAccountStatusSchema.enum.reauth_required,
        lastSyncError: WORKER_FAILURE_CODES.REAUTHORIZATION_REQUIRED,
      });
      const [settled] = await db.select().from(jobs).where(eq(jobs.id, job.id));
      expect(settled).toMatchObject({
        status: jobState.failed,
        lastError: WORKER_FAILURE_CODES.REAUTHORIZATION_REQUIRED,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
