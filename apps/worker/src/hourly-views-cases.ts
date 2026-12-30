import {
  type Db,
  hourlyViewsKey,
  jobState,
  jobs,
  jobType,
  publishRecords,
  socialAccounts,
  socialAccountViewsHourly,
  videoPerformanceSnapshots,
} from "@tikhub/db";
import {
  platformSchema,
  publishStatusSchema,
  socialAccountStatusSchema,
  utcDay,
  utcHour,
  utcHourStart,
  WORKER_FAILURE_CODES,
} from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { and, eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { refreshHourlyViews } from "./hourly-views.js";
import { maintain, readScheduler } from "./maintenance.js";
import { claim } from "./queue.js";

const hourMs = 3_600_000;

export function hourlyViewsTests(
  db: Db,
  id: (name: string) => string,
  master: string,
  env: Parameters<typeof readScheduler>[1],
) {
  const platform = platformSchema.enum;
  const publication = publishStatusSchema.enum;
  const accountStatus = socialAccountStatusSchema.enum;

  async function seedAccount(
    key: string,
    kind: typeof platform.tiktok | typeof platform.youtube,
  ) {
    const accountId = id(key);
    await db.insert(socialAccounts).values({
      id: accountId,
      userId: id("user"),
      platform: kind,
      platformAccountId: id(`${key}-external`),
      username: key,
      displayName: key,
      accessTokenEncrypted: encryptSecret("local-fixture", master),
    });
    return accountId;
  }

  function published(
    accountId: string,
    key: string,
    postId: string,
    publishedAt: Date,
  ) {
    return {
      id: id(key),
      userId: id("user"),
      mediaFileId: id("file"),
      socialAccountId: accountId,
      platform: platform.tiktok,
      status: publication.published,
      platformPostId: postId,
      scheduledAt: publishedAt,
      publishedAt,
      quotaDate: utcDay(publishedAt),
    };
  }

  async function runJob(accountId: string) {
    const jobId = id(`hourly-job-${accountId}`);
    const [inserted] = await db
      .insert(jobs)
      .values({
        id: jobId,
        type: jobType.refresh_hourly_views,
        dedupeKey: id(`hourly-test:${accountId}`),
        payload: {
          socialAccountId: accountId,
          userId: id("user"),
          hour: utcHour(),
        },
      })
      .returning({ deliveryId: jobs.deliveryId });
    const [job] = await claim(
      db,
      id("hourly-worker"),
      [jobType.refresh_hourly_views],
      1,
      { id: jobId, deliveryId: inserted.deliveryId },
    );
    expect(job?.id).toBe(jobId);
    await refreshHourlyViews(db, job, master, new AbortController().signal);
    const [settled] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    return settled;
  }

  it("refreshes TikTok views in batches of 20 and backfills without overwriting existing hours", async () => {
    const accountId = await seedAccount("hourly-tiktok", platform.tiktok);
    const now = new Date();
    const currentHour = utcHourStart(now);
    const recent = new Date(now.getTime() - 2 * 86_400_000);
    const old = new Date(now.getTime() - 20 * 86_400_000);
    const ids = Array.from({ length: 21 }, (_, index) => `post-${index}`);
    await db
      .insert(publishRecords)
      .values([
        ...ids.map((postId, index) =>
          published(accountId, `recent-${index}`, postId, recent),
        ),
        published(accountId, "old-post", "post-old", old),
      ]);
    const snapshotAt = new Date(currentHour.getTime() - 5 * hourMs);
    await db.insert(videoPerformanceSnapshots).values(
      [ids[0], ids[1]].map((postId, index) => ({
        userId: id("user"),
        platform: platform.tiktok,
        socialAccountId: accountId,
        platformVideoId: postId,
        publishRecordId: id(`recent-${index}`),
        metricDate: utcDay(snapshotAt),
        collectedAt: snapshotAt,
        viewCount: index === 0 ? 100n : 50n,
        dataStatus: "available",
        metricStates: {
          views: "available",
          likes: "platform_unavailable",
          comments: "platform_unavailable",
        },
        platformPublishedAt: recent,
      })),
    );
    const existingHour = new Date(currentHour.getTime() - 3 * hourMs);
    await db.insert(socialAccountViewsHourly).values({
      socialAccountId: accountId,
      hourStart: existingHour,
      views: 999n,
      collectedAt: new Date(existingHour.getTime() + 10 * 60_000),
    });
    const batches: string[][] = [];
    const get = vi.fn(async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.hostname).toBe("open.tiktokapis.com");
      const body = JSON.parse(String(init?.body)) as {
        filters: { video_ids: string[] };
      };
      batches.push(body.filters.video_ids);
      return Response.json({
        error: { code: "ok" },
        data: {
          videos: body.filters.video_ids.map((videoId) => ({
            id: videoId,
            view_count: 10,
          })),
        },
      });
    });
    vi.stubGlobal("fetch", get);
    try {
      const settled = await runJob(accountId);
      expect(settled.status).toBe(jobState.succeeded);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(batches).toHaveLength(2);
    expect(batches[0]).toHaveLength(20);
    expect(batches[1]).toHaveLength(1);
    expect(batches.flat()).not.toContain("post-old");
    const rows = await db
      .select()
      .from(socialAccountViewsHourly)
      .where(eq(socialAccountViewsHourly.socialAccountId, accountId));
    const byHour = new Map(
      rows.map((row) => [row.hourStart.getTime(), row.views]),
    );
    expect(byHour.get(currentHour.getTime())).toBe(210n);
    expect(byHour.get(existingHour.getTime())).toBe(999n);
    expect(
      byHour.get(new Date(existingHour.getTime() - hourMs).getTime()),
    ).toBe(150n);
    expect(byHour.get(snapshotAt.getTime())).toBe(150n);
    expect(
      byHour.get(new Date(snapshotAt.getTime() - hourMs).getTime()),
    ).toBeUndefined();
  });

  it("refreshes YouTube views in batches of 50 and ignores other channels or missing counts", async () => {
    const accountId = await seedAccount("hourly-youtube", platform.youtube);
    const now = new Date();
    const recent = new Date(now.getTime() - 86_400_000);
    const ids = Array.from({ length: 51 }, (_, index) => `yt-${index}`);
    await db.insert(publishRecords).values(
      ids.map((postId, index) => ({
        ...published(accountId, `yt-recent-${index}`, postId, recent),
        platform: platform.youtube,
      })),
    );
    const calls: string[][] = [];
    const get = vi.fn(async (input: URL | string) => {
      const url = new URL(String(input));
      expect(url.hostname).toBe("youtube.googleapis.com");
      const requested = url.searchParams
        .getAll("id")
        .flatMap((value) => value.split(","));
      calls.push(requested);
      return Response.json({
        items: [
          ...requested.map((videoId) => ({
            id: videoId,
            snippet: {
              channelId: accountId.replace(
                "hourly-youtube",
                "hourly-youtube-external",
              ),
            },
            statistics: { viewCount: "5" },
          })),
          {
            id: "foreign-video",
            snippet: { channelId: "another-channel" },
            statistics: { viewCount: "999" },
          },
        ],
      });
    });
    vi.stubGlobal("fetch", get);
    try {
      const settled = await runJob(accountId);
      expect(settled.status).toBe(jobState.succeeded);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(calls.map((batch) => batch.length)).toEqual([50, 1]);
    const [row] = await db
      .select()
      .from(socialAccountViewsHourly)
      .where(
        and(
          eq(socialAccountViewsHourly.socialAccountId, accountId),
          eq(socialAccountViewsHourly.hourStart, utcHourStart(now)),
        ),
      );
    expect(row?.views).toBe(255n);

    const silentId = await seedAccount(
      "hourly-youtube-silent",
      platform.youtube,
    );
    await db.insert(publishRecords).values({
      ...published(silentId, "yt-silent", "yt-silent-video", recent),
      platform: platform.youtube,
    });
    const silentGet = vi.fn(async () =>
      Response.json({
        items: [
          {
            id: "yt-silent-video",
            snippet: { channelId: id("hourly-youtube-silent-external") },
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", silentGet);
    try {
      const settled = await runJob(silentId);
      expect(settled.status).toBe(jobState.succeeded);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(
      await db
        .select()
        .from(socialAccountViewsHourly)
        .where(eq(socialAccountViewsHourly.socialAccountId, silentId)),
    ).toEqual([]);
  });

  it("enqueues one hourly job per active unpaused account and prunes rows older than 15 days", async () => {
    const active = await seedAccount("hourly-active", platform.tiktok);
    const pausedId = id("hourly-paused");
    await db.insert(socialAccounts).values({
      id: pausedId,
      userId: id("user"),
      platform: platform.tiktok,
      platformAccountId: id("hourly-paused-external"),
      username: "paused",
      displayName: "paused",
      paused: true,
      accessTokenEncrypted: encryptSecret("local-fixture", master),
    });
    const old = new Date(Date.now() - 16 * 86_400_000);
    const recent = new Date(Date.now() - 2 * 86_400_000);
    await db.insert(socialAccountViewsHourly).values([
      { socialAccountId: active, hourStart: old, views: 1n, collectedAt: old },
      {
        socialAccountId: active,
        hourStart: recent,
        views: 2n,
        collectedAt: recent,
      },
    ]);
    const settings = await readScheduler(db, env);
    await maintain(db, settings);
    const hour = utcHour();
    const key = hourlyViewsKey(active, hour);
    const queued = await db.select().from(jobs).where(eq(jobs.dedupeKey, key));
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      type: jobType.refresh_hourly_views,
      status: jobState.queued,
      payload: { socialAccountId: active, userId: id("user"), hour },
    });
    expect(
      await db
        .select()
        .from(jobs)
        .where(eq(jobs.dedupeKey, hourlyViewsKey(pausedId, hour))),
    ).toEqual([]);
    await db
      .update(jobs)
      .set({ status: jobState.succeeded })
      .where(eq(jobs.id, queued[0].id));
    await maintain(db, settings);
    expect(
      await db.select().from(jobs).where(eq(jobs.dedupeKey, key)),
    ).toHaveLength(1);
    const rows = await db
      .select()
      .from(socialAccountViewsHourly)
      .where(eq(socialAccountViewsHourly.socialAccountId, active));
    expect(rows.map((row) => row.hourStart.getTime())).toEqual([
      recent.getTime(),
    ]);
    await db.delete(jobs).where(eq(jobs.id, queued[0].id));
    await db.delete(socialAccounts).where(eq(socialAccounts.id, active));
    expect(
      await db
        .select()
        .from(socialAccountViewsHourly)
        .where(eq(socialAccountViewsHourly.socialAccountId, active)),
    ).toEqual([]);
  });

  it("clears hourly rows and settles failed when the platform revokes the token", async () => {
    const accountId = await seedAccount("hourly-revoked", platform.tiktok);
    const now = new Date();
    await db.insert(socialAccountViewsHourly).values({
      socialAccountId: accountId,
      hourStart: utcHourStart(now),
      views: 50n,
      collectedAt: now,
    });
    await db
      .insert(publishRecords)
      .values(
        published(
          accountId,
          "revoked-post",
          "revoked-video",
          new Date(now.getTime() - 86_400_000),
        ),
      );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          error: { code: "access_token_invalid" },
          data: { videos: [] },
        }),
      ),
    );
    try {
      const settled = await runJob(accountId);
      expect(settled).toMatchObject({
        status: jobState.failed,
        lastError: WORKER_FAILURE_CODES.REAUTHORIZATION_REQUIRED,
      });
    } finally {
      vi.unstubAllGlobals();
    }
    const [account] = await db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.id, accountId));
    expect(account.status).toBe(accountStatus.reauth_required);
    expect(
      await db
        .select()
        .from(socialAccountViewsHourly)
        .where(eq(socialAccountViewsHourly.socialAccountId, accountId)),
    ).toEqual([]);
  });
}
