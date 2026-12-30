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
  oauthPermissions,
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
      grantedScopes: [
        kind === platform.tiktok
          ? oauthPermissions.tiktok.videos
          : oauthPermissions.youtube.channel,
      ],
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
    expect(
      byHour.get(new Date(existingHour.getTime() + hourMs).getTime()),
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

  it("writes zero for the current hour when all published videos left the 15-day window", async () => {
    const accountId = await seedAccount("hourly-expired", platform.tiktok);
    const now = new Date();
    const currentHour = utcHourStart(now);
    const old = new Date(now.getTime() - 20 * 86_400_000);
    await db
      .insert(publishRecords)
      .values(published(accountId, "expired-post", "expired-video", old));
    const prior = new Date(currentHour.getTime() - 2 * hourMs);
    await db.insert(socialAccountViewsHourly).values({
      socialAccountId: accountId,
      hourStart: prior,
      views: 1000n,
      collectedAt: prior,
    });
    const get = vi.fn(async () =>
      Response.json({
        error: { code: "ok" },
        data: { videos: [] },
      }),
    );
    vi.stubGlobal("fetch", get);
    try {
      const settled = await runJob(accountId);
      expect(settled.status).toBe(jobState.succeeded);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(get).not.toHaveBeenCalled();
    const rows = await db
      .select()
      .from(socialAccountViewsHourly)
      .where(eq(socialAccountViewsHourly.socialAccountId, accountId));
    const byHour = new Map(
      rows.map((row) => [row.hourStart.getTime(), row.views]),
    );
    expect(byHour.get(prior.getTime())).toBe(1000n);
    expect(byHour.get(currentHour.getTime())).toBe(0n);
  });

  it("backfills each hour with its own 15-day cutoff and ends carry-forward at expiry", async () => {
    const accountId = await seedAccount("hourly-cutoff", platform.tiktok);
    const now = new Date();
    const currentHour = utcHourStart(now);
    const windowStart = new Date(currentHour.getTime() - 23 * hourMs);
    const publishedAt = new Date(
      currentHour.getTime() - 15 * 86_400_000 - 12 * hourMs,
    );
    const snapshotAt = new Date(windowStart.getTime() - hourMs);
    await db
      .insert(publishRecords)
      .values(published(accountId, "cutoff-post", "cutoff-video", publishedAt));
    await db.insert(videoPerformanceSnapshots).values({
      userId: id("user"),
      platform: platform.tiktok,
      socialAccountId: accountId,
      platformVideoId: "cutoff-video",
      publishRecordId: id("cutoff-post"),
      metricDate: utcDay(snapshotAt),
      collectedAt: snapshotAt,
      viewCount: 100n,
      dataStatus: "available",
      metricStates: {
        views: "available",
        likes: "platform_unavailable",
        comments: "platform_unavailable",
      },
      platformPublishedAt: publishedAt,
    });
    const get = vi.fn(async () =>
      Response.json({ error: { code: "ok" }, data: { videos: [] } }),
    );
    vi.stubGlobal("fetch", get);
    try {
      const settled = await runJob(accountId);
      expect(settled.status).toBe(jobState.succeeded);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(get).not.toHaveBeenCalled();
    const rows = await db
      .select()
      .from(socialAccountViewsHourly)
      .where(eq(socialAccountViewsHourly.socialAccountId, accountId));
    const byHour = new Map(
      rows.map((row) => [row.hourStart.getTime(), row.views]),
    );
    expect(byHour.get(windowStart.getTime())).toBe(100n);
    expect(
      byHour.get(new Date(currentHour.getTime() - 12 * hourMs).getTime()),
    ).toBe(100n);
    expect(
      byHour.get(new Date(currentHour.getTime() - 11 * hourMs).getTime()),
    ).toBe(0n);
    expect(byHour.get(currentHour.getTime())).toBe(0n);
  });

  it("skips a zero first-run backfill total when an eligible work has no snapshot", async () => {
    const accountId = await seedAccount(
      "hourly-zero-unmeasured",
      platform.tiktok,
    );
    const currentHour = utcHourStart();
    const recent = new Date(Date.now() - 2 * 86_400_000);
    await db
      .insert(publishRecords)
      .values([
        published(accountId, "zero-a", "zero-a-video", recent),
        published(accountId, "zero-b", "zero-b-video", recent),
      ]);
    const snapshotAt = new Date(currentHour.getTime() - 2 * hourMs);
    await db.insert(videoPerformanceSnapshots).values({
      userId: id("user"),
      platform: platform.tiktok,
      socialAccountId: accountId,
      platformVideoId: "zero-a-video",
      publishRecordId: id("zero-a"),
      metricDate: utcDay(snapshotAt),
      collectedAt: snapshotAt,
      viewCount: 0n,
      dataStatus: "available",
      metricStates: {
        views: "available",
        likes: "platform_unavailable",
        comments: "platform_unavailable",
      },
      platformPublishedAt: recent,
    });
    const get = vi.fn(async (_input: URL | string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        filters: { video_ids: string[] };
      };
      return Response.json({
        error: { code: "ok" },
        data: {
          videos: body.filters.video_ids.map((videoId) => ({
            id: videoId,
            view_count: 0,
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
    const rows = await db
      .select()
      .from(socialAccountViewsHourly)
      .where(eq(socialAccountViewsHourly.socialAccountId, accountId));
    const byHour = new Map(
      rows.map((row) => [row.hourStart.getTime(), row.views]),
    );
    expect(byHour.get(snapshotAt.getTime())).toBeUndefined();
    expect(
      byHour.get(new Date(snapshotAt.getTime() + hourMs).getTime()),
    ).toBeUndefined();
    expect(byHour.get(currentHour.getTime())).toBe(0n);
  });

  it("writes zero first-run backfill when every eligible work is measured at zero", async () => {
    const accountId = await seedAccount(
      "hourly-zero-measured",
      platform.tiktok,
    );
    const currentHour = utcHourStart();
    const recent = new Date(Date.now() - 2 * 86_400_000);
    await db
      .insert(publishRecords)
      .values([
        published(accountId, "zero-all-a", "zero-all-a-video", recent),
        published(accountId, "zero-all-b", "zero-all-b-video", recent),
      ]);
    const snapshotAt = new Date(currentHour.getTime() - 2 * hourMs);
    await db.insert(videoPerformanceSnapshots).values(
      ["zero-all-a", "zero-all-b"].map((key) => ({
        userId: id("user"),
        platform: platform.tiktok,
        socialAccountId: accountId,
        platformVideoId: `${key}-video`,
        publishRecordId: id(key),
        metricDate: utcDay(snapshotAt),
        collectedAt: snapshotAt,
        viewCount: 0n,
        dataStatus: "available",
        metricStates: {
          views: "available",
          likes: "platform_unavailable",
          comments: "platform_unavailable",
        },
        platformPublishedAt: recent,
      })),
    );
    const get = vi.fn(async (_input: URL | string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        filters: { video_ids: string[] };
      };
      return Response.json({
        error: { code: "ok" },
        data: {
          videos: body.filters.video_ids.map((videoId) => ({
            id: videoId,
            view_count: 0,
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
    const rows = await db
      .select()
      .from(socialAccountViewsHourly)
      .where(eq(socialAccountViewsHourly.socialAccountId, accountId));
    const byHour = new Map(
      rows.map((row) => [row.hourStart.getTime(), row.views]),
    );
    expect(byHour.get(snapshotAt.getTime())).toBe(0n);
    expect(byHour.get(new Date(snapshotAt.getTime() + hourMs).getTime())).toBe(
      0n,
    );
    expect(byHour.get(currentHour.getTime())).toBe(0n);
  });

  it("skips the current snapshot when the platform response omits requested videos", async () => {
    const accountId = await seedAccount("hourly-partial", platform.youtube);
    const recent = new Date(Date.now() - 86_400_000);
    await db.insert(publishRecords).values([
      {
        ...published(accountId, "partial-a", "partial-video-a", recent),
        platform: platform.youtube,
      },
      {
        ...published(accountId, "partial-b", "partial-video-b", recent),
        platform: platform.youtube,
      },
    ]);
    const currentHour = utcHourStart();
    const snapshotAt = new Date(currentHour.getTime() - 2 * hourMs);
    await db.insert(videoPerformanceSnapshots).values(
      ["partial-a", "partial-b"].map((key) => ({
        userId: id("user"),
        platform: platform.youtube,
        socialAccountId: accountId,
        platformVideoId: `${key.replace("partial-", "partial-video-")}`,
        publishRecordId: id(key),
        metricDate: utcDay(snapshotAt),
        collectedAt: snapshotAt,
        viewCount: 10n,
        dataStatus: "available",
        metricStates: {
          views: "available",
          likes: "platform_unavailable",
          comments: "platform_unavailable",
        },
        platformPublishedAt: recent,
      })),
    );
    const get = vi.fn(async (input: URL | string) => {
      const url = new URL(String(input));
      const requested = url.searchParams
        .getAll("id")
        .flatMap((value) => value.split(","));
      return Response.json({
        items: requested.slice(0, 1).map((videoId) => ({
          id: videoId,
          snippet: { channelId: id("hourly-partial-external") },
          statistics: { viewCount: "10" },
        })),
      });
    });
    vi.stubGlobal("fetch", get);
    try {
      const settled = await runJob(accountId);
      expect(settled.status).toBe(jobState.succeeded);
    } finally {
      vi.unstubAllGlobals();
    }
    const rows = await db
      .select()
      .from(socialAccountViewsHourly)
      .where(eq(socialAccountViewsHourly.socialAccountId, accountId));
    const byHour = new Map(
      rows.map((row) => [row.hourStart.getTime(), row.views]),
    );
    expect(byHour.get(snapshotAt.getTime())).toBe(20n);
    expect(byHour.get(currentHour.getTime())).toBeUndefined();
  });

  it("does not zero gap hours when another eligible work has no snapshot", async () => {
    const accountId = await seedAccount(
      "hourly-gap-unmeasured",
      platform.tiktok,
    );
    const currentHour = utcHourStart();
    const measured = new Date(currentHour.getTime() - 12 * hourMs);
    const expiredPublishedAt = new Date(
      measured.getTime() - 15 * 86_400_000 + 30 * 60_000,
    );
    const livePublishedAt = new Date(measured.getTime() - 24 * hourMs);
    await db
      .insert(publishRecords)
      .values([
        published(accountId, "gap-a", "gap-a-video", expiredPublishedAt),
        published(accountId, "gap-b", "gap-b-video", livePublishedAt),
      ]);
    await db.insert(socialAccountViewsHourly).values({
      socialAccountId: accountId,
      hourStart: measured,
      views: 150n,
      collectedAt: new Date(measured.getTime() + 10 * 60_000),
    });
    await db.insert(videoPerformanceSnapshots).values({
      userId: id("user"),
      platform: platform.tiktok,
      socialAccountId: accountId,
      platformVideoId: "gap-a-video",
      publishRecordId: id("gap-a"),
      metricDate: utcDay(new Date(measured.getTime() + 5 * 60_000)),
      collectedAt: new Date(measured.getTime() + 5 * 60_000),
      viewCount: 100n,
      dataStatus: "available",
      metricStates: {
        views: "available",
        likes: "platform_unavailable",
        comments: "platform_unavailable",
      },
      platformPublishedAt: expiredPublishedAt,
    });
    const requested: string[][] = [];
    const get = vi.fn(async (_input: URL | string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        filters: { video_ids: string[] };
      };
      requested.push(body.filters.video_ids);
      return Response.json({
        error: { code: "ok" },
        data: {
          videos: body.filters.video_ids.map((videoId) => ({
            id: videoId,
            view_count: 50,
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
    expect(requested).toEqual([["gap-b-video"]]);
    const rows = await db
      .select()
      .from(socialAccountViewsHourly)
      .where(eq(socialAccountViewsHourly.socialAccountId, accountId));
    const byHour = new Map(
      rows.map((row) => [row.hourStart.getTime(), row.views]),
    );
    expect(byHour.get(measured.getTime())).toBe(150n);
    expect(
      byHour.get(new Date(measured.getTime() + hourMs).getTime()),
    ).toBeUndefined();
    expect(
      byHour.get(new Date(currentHour.getTime() - hourMs).getTime()),
    ).toBeUndefined();
    expect(byHour.get(currentHour.getTime())).toBe(50n);
  });

  it("zero-fills expired hours from publish records even without snapshots", async () => {
    const accountId = await seedAccount(
      "hourly-expiry-no-snapshot",
      platform.tiktok,
    );
    const currentHour = utcHourStart();
    const measured = new Date(currentHour.getTime() - 12 * hourMs);
    const publishedAt = new Date(
      measured.getTime() - 15 * 86_400_000 + 30 * 60_000,
    );
    await db
      .insert(publishRecords)
      .values(
        published(
          accountId,
          "no-snapshot-post",
          "no-snapshot-video",
          publishedAt,
        ),
      );
    await db.insert(socialAccountViewsHourly).values({
      socialAccountId: accountId,
      hourStart: measured,
      views: 100n,
      collectedAt: new Date(measured.getTime() + 10 * 60_000),
    });
    const get = vi.fn(async () =>
      Response.json({ error: { code: "ok" }, data: { videos: [] } }),
    );
    vi.stubGlobal("fetch", get);
    try {
      const settled = await runJob(accountId);
      expect(settled.status).toBe(jobState.succeeded);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(get).not.toHaveBeenCalled();
    const rows = await db
      .select()
      .from(socialAccountViewsHourly)
      .where(eq(socialAccountViewsHourly.socialAccountId, accountId));
    const byHour = new Map(
      rows.map((row) => [row.hourStart.getTime(), row.views]),
    );
    expect(byHour.get(measured.getTime())).toBe(100n);
    expect(byHour.get(new Date(measured.getTime() + hourMs).getTime())).toBe(
      0n,
    );
    expect(byHour.get(new Date(currentHour.getTime() - hourMs).getTime())).toBe(
      0n,
    );
    expect(byHour.get(currentHour.getTime())).toBe(0n);
  });

  it("cancels instead of restoring hourly rows when credentials change during collection", async () => {
    for (const mode of ["token", "scope"] as const) {
      const accountId = await seedAccount(
        `hourly-inflight-${mode}`,
        platform.tiktok,
      );
      const recent = new Date(Date.now() - 86_400_000);
      await db
        .insert(publishRecords)
        .values(
          published(
            accountId,
            `inflight-${mode}-post`,
            `inflight-${mode}-video`,
            recent,
          ),
        );
      const get = vi.fn(async () => {
        await db
          .update(socialAccounts)
          .set(
            mode === "token"
              ? { accessTokenEncrypted: encryptSecret("rotated", master) }
              : { grantedScopes: ["user.info.basic"] },
          )
          .where(eq(socialAccounts.id, accountId));
        return Response.json({
          error: { code: "ok" },
          data: {
            videos: [{ id: `inflight-${mode}-video`, view_count: 42 }],
          },
        });
      });
      vi.stubGlobal("fetch", get);
      try {
        const settled = await runJob(accountId);
        expect(settled.status).toBe(jobState.cancelled);
      } finally {
        vi.unstubAllGlobals();
      }
      expect(
        await db
          .select()
          .from(socialAccountViewsHourly)
          .where(eq(socialAccountViewsHourly.socialAccountId, accountId)),
      ).toEqual([]);
    }
  });

  it("excludes platform-unavailable records from the hourly coverage check", async () => {
    const accountId = await seedAccount("hourly-unavailable", platform.tiktok);
    const recent = new Date(Date.now() - 86_400_000);
    await db.insert(publishRecords).values([
      published(accountId, "unavailable-live", "live-video", recent),
      {
        ...published(accountId, "unavailable-gone", "gone-video", recent),
        platformUnavailable: true,
      },
    ]);
    const requested: string[][] = [];
    const get = vi.fn(async (_input: URL | string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        filters: { video_ids: string[] };
      };
      requested.push(body.filters.video_ids);
      return Response.json({
        error: { code: "ok" },
        data: {
          videos: body.filters.video_ids.map((videoId) => ({
            id: videoId,
            view_count: 42,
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
    expect(requested).toEqual([["live-video"]]);
    const rows = await db
      .select()
      .from(socialAccountViewsHourly)
      .where(eq(socialAccountViewsHourly.socialAccountId, accountId));
    expect(rows).toHaveLength(1);
    expect(rows[0].views).toBe(42n);
  });

  it("does not backfill across an existing hourly snapshot before the window", async () => {
    const accountId = await seedAccount("hourly-cross-window", platform.tiktok);
    const now = new Date();
    const currentHour = utcHourStart(now);
    const windowStart = new Date(currentHour.getTime() - 23 * hourMs);
    const earlier = new Date(currentHour.getTime() - 24 * hourMs);
    const publishedAt = new Date(earlier.getTime() - 2 * hourMs);
    const snapshotAt = new Date(earlier.getTime() - hourMs);
    await db
      .insert(publishRecords)
      .values(
        published(
          accountId,
          "cross-window-post",
          "cross-window-video",
          publishedAt,
        ),
      );
    await db.insert(socialAccountViewsHourly).values({
      socialAccountId: accountId,
      hourStart: earlier,
      views: 999n,
      collectedAt: new Date(earlier.getTime() + 10 * 60_000),
    });
    await db.insert(videoPerformanceSnapshots).values({
      userId: id("user"),
      platform: platform.tiktok,
      socialAccountId: accountId,
      platformVideoId: "cross-window-video",
      publishRecordId: id("cross-window-post"),
      metricDate: utcDay(snapshotAt),
      collectedAt: snapshotAt,
      viewCount: 150n,
      dataStatus: "available",
      metricStates: {
        views: "available",
        likes: "platform_unavailable",
        comments: "platform_unavailable",
      },
      platformPublishedAt: publishedAt,
    });
    const get = vi.fn(async (_input: URL | string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        filters: { video_ids: string[] };
      };
      return Response.json({
        error: { code: "ok" },
        data: {
          videos: body.filters.video_ids.map((videoId) => ({
            id: videoId,
            view_count: 150,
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
    const rows = await db
      .select()
      .from(socialAccountViewsHourly)
      .where(eq(socialAccountViewsHourly.socialAccountId, accountId));
    const byHour = new Map(
      rows.map((row) => [row.hourStart.getTime(), row.views]),
    );
    expect(byHour.get(earlier.getTime())).toBe(999n);
    expect(byHour.get(windowStart.getTime())).toBeUndefined();
    expect(byHour.get(currentHour.getTime())).toBe(150n);
  });

  it("writes zero at the first expired hour even after a measured snapshot", async () => {
    const accountId = await seedAccount(
      "hourly-expiry-measured",
      platform.tiktok,
    );
    const now = new Date();
    const currentHour = utcHourStart(now);
    const measured = new Date(currentHour.getTime() - 12 * hourMs);
    const publishedAt = new Date(
      measured.getTime() - 15 * 86_400_000 + 30 * 60_000,
    );
    await db
      .insert(publishRecords)
      .values(
        published(accountId, "measured-post", "measured-video", publishedAt),
      );
    await db.insert(socialAccountViewsHourly).values({
      socialAccountId: accountId,
      hourStart: measured,
      views: 100n,
      collectedAt: new Date(measured.getTime() + 10 * 60_000),
    });
    await db.insert(videoPerformanceSnapshots).values({
      userId: id("user"),
      platform: platform.tiktok,
      socialAccountId: accountId,
      platformVideoId: "measured-video",
      publishRecordId: id("measured-post"),
      metricDate: utcDay(new Date(measured.getTime() + 5 * 60_000)),
      collectedAt: new Date(measured.getTime() + 5 * 60_000),
      viewCount: 100n,
      dataStatus: "available",
      metricStates: {
        views: "available",
        likes: "platform_unavailable",
        comments: "platform_unavailable",
      },
      platformPublishedAt: publishedAt,
    });
    const get = vi.fn(async () =>
      Response.json({ error: { code: "ok" }, data: { videos: [] } }),
    );
    vi.stubGlobal("fetch", get);
    try {
      const settled = await runJob(accountId);
      expect(settled.status).toBe(jobState.succeeded);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(get).not.toHaveBeenCalled();
    const rows = await db
      .select()
      .from(socialAccountViewsHourly)
      .where(eq(socialAccountViewsHourly.socialAccountId, accountId));
    const byHour = new Map(
      rows.map((row) => [row.hourStart.getTime(), row.views]),
    );
    expect(byHour.get(measured.getTime())).toBe(100n);
    expect(byHour.get(new Date(measured.getTime() + hourMs).getTime())).toBe(
      0n,
    );
    expect(byHour.get(currentHour.getTime())).toBe(0n);
  });

  it("ignores platform-unavailable records during historical backfill", async () => {
    const accountId = await seedAccount(
      "hourly-unavailable-backfill",
      platform.tiktok,
    );
    const now = new Date();
    const currentHour = utcHourStart(now);
    const snapshotAt = new Date(currentHour.getTime() - 3 * hourMs);
    const publishedAt = new Date(now.getTime() - 2 * 86_400_000);
    await db.insert(publishRecords).values({
      ...published(
        accountId,
        "unavailable-backfill-post",
        "unavailable-backfill-video",
        publishedAt,
      ),
      platformUnavailable: true,
    });
    await db.insert(videoPerformanceSnapshots).values({
      userId: id("user"),
      platform: platform.tiktok,
      socialAccountId: accountId,
      platformVideoId: "unavailable-backfill-video",
      publishRecordId: id("unavailable-backfill-post"),
      metricDate: utcDay(snapshotAt),
      collectedAt: snapshotAt,
      viewCount: 500n,
      dataStatus: "available",
      metricStates: {
        views: "available",
        likes: "platform_unavailable",
        comments: "platform_unavailable",
      },
      platformPublishedAt: publishedAt,
    });
    const get = vi.fn(async () =>
      Response.json({ error: { code: "ok" }, data: { videos: [] } }),
    );
    vi.stubGlobal("fetch", get);
    try {
      const settled = await runJob(accountId);
      expect(settled.status).toBe(jobState.succeeded);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(get).not.toHaveBeenCalled();
    expect(
      await db
        .select()
        .from(socialAccountViewsHourly)
        .where(eq(socialAccountViewsHourly.socialAccountId, accountId)),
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
