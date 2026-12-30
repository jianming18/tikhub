import { randomUUID } from "node:crypto";
import {
  oauthPermissions,
  type Platform,
  type PlatformSample,
  platformSchema,
  storedKpiStatusSchema,
  utcDay,
  youtubeAnalyticsScope,
} from "@tikhub/shared";
import { and, eq, lt, sql } from "drizzle-orm";
import type { Db } from "./client.js";
import type { Transaction } from "./queue.js";
import {
  adminMetricEvents,
  platformRequests,
  socialAccountMetricsDaily,
  type socialAccounts,
  socialAccountViewsHourly,
  videoPerformanceSnapshots,
  youtubeDailyReports,
  youtubeSubscriptions,
} from "./schema/index.js";

type Writer = Pick<Db, "insert">;
const status = storedKpiStatusSchema.enum;

export function snapshotStates(
  metrics: Record<string, bigint | null>,
  failed = false,
) {
  const dataStatus = failed
    ? status.sync_failed
    : Object.values(metrics).some((value) => value !== null)
      ? status.available
      : status.platform_unavailable;
  const metricStates = Object.fromEntries(
    Object.entries(metrics).map(([key, value]) => [
      key,
      failed
        ? status.sync_failed
        : value === null
          ? status.platform_unavailable
          : status.available,
    ]),
  );
  return { dataStatus, metricStates };
}

export async function saveAccountSnapshot(
  db: Writer,
  account: string,
  collectedAt: Date,
  metrics: {
    followerCount: bigint | null;
    totalViews: bigint | null;
    totalLikes: bigint | null;
    videoCount: bigint | null;
  },
  failed = false,
) {
  const t = socialAccountMetricsDaily;
  const values = {
    ...metrics,
    collectedAt,
    ...snapshotStates(
      {
        followers: metrics.followerCount,
        views: metrics.totalViews,
        likes: metrics.totalLikes,
        video_count: metrics.videoCount,
      },
      failed,
    ),
  };
  await db
    .insert(t)
    .values({
      ...values,
      id: randomUUID(),
      socialAccountId: account,
      metricDate: utcDay(collectedAt),
    })
    .onConflictDoUpdate({
      target: [t.socialAccountId, t.metricDate],
      set: values,
      setWhere: sql`${t.collectedAt} <= ${collectedAt.toISOString()} and (${values.dataStatus} <> ${status.sync_failed} or ${t.dataStatus} <> ${status.available})`,
    });
}

export async function saveVideoSnapshots(
  db: Writer,
  rows: (typeof videoPerformanceSnapshots.$inferInsert)[],
) {
  if (!rows.length) return;
  const t = videoPerformanceSnapshots;
  await db
    .insert(t)
    .values(rows)
    .onConflictDoUpdate({
      target: [t.socialAccountId, t.platformVideoId, t.metricDate],
      set: {
        collectedAt: sql`excluded.collected_at`,
        dataStatus: sql`excluded.data_status`,
        metricStates: sql`excluded.metric_states`,
        viewCount: sql`excluded.view_count`,
        likeCount: sql`excluded.like_count`,
        commentCount: sql`excluded.comment_count`,
        shareCount: sql`excluded.share_count`,
        platformDetails: sql`excluded.platform_details`,
        platformTitle: sql`excluded.platform_title`,
        platformPublishedAt: sql`excluded.platform_published_at`,
        mediaFileId: sql`excluded.media_file_id`,
        publishRecordId: sql`excluded.publish_record_id`,
      },
      setWhere: sql`excluded.collected_at >= ${t.collectedAt} and (excluded.data_status <> ${status.sync_failed} or ${t.dataStatus} <> ${status.available})`,
    });
}

export async function saveHourlyViewSnapshot(
  db: Writer,
  row: typeof socialAccountViewsHourly.$inferInsert,
) {
  const t = socialAccountViewsHourly;
  await db
    .insert(t)
    .values(row)
    .onConflictDoUpdate({
      target: [t.socialAccountId, t.hourStart],
      set: { views: row.views, collectedAt: row.collectedAt },
      setWhere: sql`${t.collectedAt} <= ${row.collectedAt.toISOString()}`,
    });
}

export async function backfillHourlyViewSnapshots(
  db: Writer,
  rows: (typeof socialAccountViewsHourly.$inferInsert)[],
) {
  if (!rows.length) return;
  await db.insert(socialAccountViewsHourly).values(rows).onConflictDoNothing();
}

export async function deleteHourlyViewsBefore(db: Db, before: Date) {
  await db
    .delete(socialAccountViewsHourly)
    .where(lt(socialAccountViewsHourly.hourStart, before));
}

type MetricEvent = typeof adminMetricEvents.$inferInsert;
export async function recordMetricEvents(db: Writer, events: MetricEvent[]) {
  if (events.length)
    await db.insert(adminMetricEvents).values(events).onConflictDoNothing();
}

// Caller holds the account row lock. Scope loss must not invalidate unrelated platform capabilities.
export async function clearUnauthorizedInsights(
  tx: Transaction,
  account: Pick<
    typeof socialAccounts.$inferSelect,
    "id" | "userId" | "platform"
  >,
  scopes: string[] | null,
  revoked = false,
) {
  const tiktok = account.platform === platformSchema.enum.tiktok;
  if (revoked || (tiktok && !scopes?.includes("video.list")))
    await tx
      .delete(videoPerformanceSnapshots)
      .where(
        and(
          eq(videoPerformanceSnapshots.userId, account.userId),
          eq(videoPerformanceSnapshots.socialAccountId, account.id),
        ),
      );
  if (revoked && !tiktok)
    await tx
      .delete(youtubeSubscriptions)
      .where(eq(youtubeSubscriptions.socialAccountId, account.id));
  if (revoked || (!tiktok && !scopes?.includes(youtubeAnalyticsScope)))
    await tx
      .delete(youtubeDailyReports)
      .where(eq(youtubeDailyReports.socialAccountId, account.id));
  if (revoked || (tiktok && scopes && !scopes.includes("user.info.stats")))
    await tx
      .delete(socialAccountMetricsDaily)
      .where(eq(socialAccountMetricsDaily.socialAccountId, account.id));
  if (
    revoked ||
    (tiktok && scopes && !scopes.includes("video.list")) ||
    (!tiktok && scopes && !scopes.includes(oauthPermissions.youtube.channel))
  )
    await tx
      .delete(socialAccountViewsHourly)
      .where(eq(socialAccountViewsHourly.socialAccountId, account.id));
}

export function platformRecorder(
  db: Writer,
  platform: Platform,
  socialAccountId: string | null,
) {
  return async (samples: PlatformSample[]) => {
    // 分片数随视频大小增长，限制单次 INSERT 的绑定参数和临时内存。
    const batchSize = 500;
    for (let i = 0; i < samples.length; i += batchSize) {
      await db
        .insert(platformRequests)
        .values(
          samples
            .slice(i, i + batchSize)
            .map((sample) => ({ ...sample, platform, socialAccountId })),
        )
        .onConflictDoNothing();
    }
  };
}
