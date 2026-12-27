import {
  socialAccounts,
  adminStorageMetricsDaily as storageDaily,
  storageNodes,
  users,
  youtubeSubscriptions as yt,
} from "@tikhub/db";
import { cached } from "@tikhub/redis";
import {
  adminOverviewSchema,
  ERROR_CODES,
  insightWindow,
  platformMetricsSchema,
  platformSchema,
  socialAccountStatusSchema,
  utcDay,
  utcDays,
} from "@tikhub/shared";
import { and, count, eq, gte, lt, max, sql } from "drizzle-orm";
import { webDb } from "../database";
import { getYouTubeWebhookMode } from "../env";
import { ApiFailure } from "../http";
import { missingTraffic, siteTraffic } from "../platform-traffic";
import { webRedis } from "../redis";

type Period = { from?: string; to?: string };
type Window = ReturnType<typeof insightWindow>;
type Event = {
  date: string;
  metric: string;
  total: string;
};

async function events(window: Window, metrics: string[]) {
  const { rows } = await webDb().execute<Event>(sql`
    select (occurred_at at time zone 'UTC')::date::text date, metric,
      sum(value)::text total
    from admin_metric_events
    where metric in (${sql.join(
      metrics.map((metric) => sql`${metric}`),
      sql`,`,
    )})
      and occurred_at >= ${new Date(window.from).toISOString()}::timestamptz and occurred_at < ${new Date(window.to).toISOString()}::timestamptz
    group by 1,2 order by 1
  `);
  return rows;
}

function sum(rows: Event[], metric: string) {
  const selected = rows.filter((event) => event.metric === metric);
  return selected.length
    ? selected.reduce((total, event) => total + Number(event.total), 0)
    : null;
}

async function uploadsToday(nodeId?: string) {
  const { from, to } = insightWindow({}, 1, true);
  const {
    rows: [row],
  } = await webDb().execute<{
    first: string | null;
    videos: number;
    bytes: string;
  }>(sql`
    select (least(
      (select min(occurred_at) from admin_metric_events where metric = 'video_upload'),
      (select occurred_at from admin_metric_events where metric = 'upload_coverage' and event_key = 'start')
    ) at time zone 'UTC')::date::text as first,
      count(*)::int as videos, coalesce(sum(value),0)::text as bytes
    from admin_metric_events
    where metric = 'video_upload'
      and occurred_at >= ${new Date(from).toISOString()}::timestamptz
      and occurred_at < ${new Date(to).toISOString()}::timestamptz
      ${nodeId ? sql`and dimension_key = ${nodeId}` : sql``}
  `);
  // 无采集起点时不能把历史缺测当作零上传。
  return row.first && row.first <= from
    ? {
        videos: row.videos,
        bytes: Number(row.bytes),
        partial: row.first === from,
      }
    : null;
}

export async function storageMetrics(
  query: Period & { storageNodeId?: string },
) {
  const db = webDb();
  const window = insightWindow(query, 7, true);
  if (query.storageNodeId) {
    const [node] = await db
      .select({ id: storageNodes.id })
      .from(storageNodes)
      .where(eq(storageNodes.id, query.storageNodeId));
    if (!node)
      throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Storage node not found");
  }
  const dailyQuery = db
    .select({
      date: storageDaily.metricDate,
      storageNodeId: storageDaily.storageNodeId,
      usedBytes: sql<string>`${storageDaily.usedBytes}`.mapWith(Number),
    })
    .from(storageDaily)
    .where(
      and(
        gte(storageDaily.metricDate, window.from),
        lt(storageDaily.metricDate, window.to),
        query.storageNodeId
          ? eq(storageDaily.storageNodeId, query.storageNodeId)
          : undefined,
      ),
    )
    .orderBy(storageDaily.metricDate, storageDaily.storageNodeId);
  const [daily, uploads] = await Promise.all([
    dailyQuery,
    uploadsToday(query.storageNodeId),
  ]);
  return { uploadsToday: uploads, daily };
}

async function youtubeWebhookMetrics() {
  const valid = sql`${yt.expiresAt} > now()`;
  const [row] = await webDb()
    .select({
      pending: sql<number>`count(*) filter(where ${yt.expiresAt} is null and ${yt.pendingUntil} > now())::int`,
      expired: sql<number>`count(*) filter(where ${yt.expiresAt} <= now() or (${yt.expiresAt} is null and ${yt.pendingUntil} <= now()))::int`,
      waiting: sql<number>`count(*) filter(where ${valid} and ${yt.lastReceivedAt} is null)::int`,
      receiving: sql<number>`count(*) filter(where ${valid} and ${yt.lastReceivedAt} is not null)::int`,
      unsubscribed: sql<number>`count(*) filter(where ${yt.socialAccountId} is null)::int`,
      last: max(yt.lastReceivedAt),
    })
    .from(socialAccounts)
    .leftJoin(
      yt,
      and(
        eq(yt.socialAccountId, socialAccounts.id),
        eq(yt.channelId, socialAccounts.platformAccountId),
      ),
    )
    .where(
      and(
        eq(socialAccounts.platform, platformSchema.enum.youtube),
        eq(socialAccounts.status, socialAccountStatusSchema.enum.active),
      ),
    );
  return {
    ...row,
    mode: getYouTubeWebhookMode(),
    lastReceivedAt: row.last?.toISOString() ?? null,
  };
}

export async function platformMetrics() {
  const [youtubeWebhook, accounts, traffic] = await Promise.all([
    youtubeWebhookMetrics(),
    webDb()
      .select({ platform: socialAccounts.platform, total: count() })
      .from(socialAccounts)
      .where(eq(socialAccounts.status, socialAccountStatusSchema.enum.active))
      .groupBy(socialAccounts.platform),
    siteTraffic(),
  ]);
  const { tiktok, youtube } = platformSchema.enum;
  const authorized = { [tiktok]: 0, [youtube]: 0 };
  for (const row of accounts) authorized[row.platform] = row.total;
  return platformMetricsSchema.parse({
    youtubeWebhook,
    authorized,
    traffic: {
      [tiktok]: traffic.get(tiktok) ?? missingTraffic,
      [youtube]: traffic.get(youtube) ?? missingTraffic,
    },
  });
}

export function cachedAdminOverview() {
  return cached(
    webRedis(),
    "admin",
    ["overview", utcDay()],
    15,
    adminOverviewSchema,
    adminOverview,
  );
}
export async function adminOverview() {
  const window = insightWindow({}, 7, true);
  const [activity, signups, [{ totalUsers }]] = await Promise.all([
    events(window, ["active_user"]),
    webDb()
      .select({
        date: sql<string>`(${users.createdAt} at time zone 'UTC')::date::text`,
        registrations: count(),
      })
      .from(users)
      .where(
        and(
          gte(users.createdAt, new Date(window.from)),
          lt(users.createdAt, new Date(window.to)),
        ),
      )
      .groupBy(sql`1`),
    webDb().select({ totalUsers: count() }).from(users),
  ]);
  const days = utcDays(window.from, window.to).map((date) => ({
    date,
    registrations: signups.find((row) => row.date === date)?.registrations ?? 0,
    activeUsers: sum(
      activity.filter((row) => row.date === date),
      "active_user",
    ),
  }));
  return adminOverviewSchema.parse({ daily: days, totalUsers });
}
