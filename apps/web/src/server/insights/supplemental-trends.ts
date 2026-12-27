import {
  videoPerformanceSnapshots as v,
  youtubeDailyReports as y,
} from "@tikhub/db";
import {
  type InsightMetric,
  platformSchema,
  type trendResultSchema,
} from "@tikhub/shared";
import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { z } from "zod";
import { webDb } from "../database";
import {
  aggregateMetrics,
  coverage,
  metricStatus,
  unavailable,
} from "./metrics";

type Summary = NonNullable<
  z.output<typeof trendResultSchema>["series"][number]["summary"]
>;
type Account = {
  points: InsightMetric[];
  change: InsightMetric;
  videoCount?: number;
};
const observed = (
  value: number,
  collectedAt: string | null,
): InsightMetric => ({ status: metricStatus.available, value, collectedAt });

export async function dailyLikes(
  ids: string[],
  window: { from: string; to: string },
  dates: string[],
) {
  const rows = await webDb()
    .select({
      id: y.socialAccountId,
      date: y.reportDate,
      likes: y.likes,
      at: y.collectedAt,
    })
    .from(y)
    .where(
      and(
        inArray(y.socialAccountId, ids),
        gte(y.reportDate, window.from),
        lt(y.reportDate, window.to),
      ),
    );
  // Report dates are Pacific calendar labels. Do not shift them by the collection time.
  const index = new Map(
    rows.map((r) => [
      `${r.id}:${r.date}`,
      observed(r.likes, r.at.toISOString()),
    ]),
  );
  return ids.map((id) => ({
    points: dates.map((date) => index.get(`${id}:${date}`) ?? unavailable()),
    change: unavailable(),
  }));
}

export async function syncedViews(
  owner: string | null,
  ids: string[],
  window: { from: string; to: string },
  dates: string[],
) {
  // Telescoping differences retain one closing observation per video. Collapse all
  // pre-window history into the opening balance before returning rows to Node.
  const { rows } = await webDb().execute<{
    id: string;
    day: string;
    at: string;
    balance: string;
    added: string;
    growth: string | null;
  }>(sql`
 with samples as (
 select ${v.socialAccountId} as id, ${v.metricDate} as d, ${v.collectedAt} as at,
 ${v.viewCount} as views, (${v.platformPublishedAt} at time zone 'UTC')::date as published,
 lag(${v.viewCount}) over (partition by ${v.socialAccountId},${v.platformVideoId} order by ${v.metricDate}) as prior
 from ${v} where ${and(owner === null ? undefined : eq(v.userId, owner), eq(v.platform, platformSchema.enum.tiktok), inArray(v.socialAccountId, ids), lt(v.metricDate, window.to))}
 and ${v.viewCount} is not null and ${v.viewCount} >= 0 and ${v.dataStatus}=${metricStatus.available}
 )
 select id, greatest(d,${window.from}::date)::text as day,max(at) as at,
 sum(views-coalesce(prior,0)) as balance,count(*) filter(where prior is null) as added,
 sum(views-coalesce(prior,0)) filter(where d>=${window.from}::date and (prior is not null or published between ${window.from}::date and d)) as growth
 from samples group by 1,2 order by 2`);
  const grouped = Map.groupBy(rows, (row) => row.id);
  return ids.map((id) => {
    const byDay = new Map(grouped.get(id)?.map((row) => [row.day, row]));
    let total = 0,
      videoCount = 0,
      growth: number | null = null,
      latest: string | null = null;
    const points = dates.map((date) => {
      const row = byDay.get(date);
      if (row) {
        total += Number(row.balance);
        videoCount += Number(row.added);
        latest = new Date(row.at).toISOString();
        if (row.growth !== null) growth = (growth ?? 0) + Number(row.growth);
      }
      return videoCount ? observed(total, latest) : unavailable();
    });
    return {
      points,
      videoCount,
      change: growth === null ? unavailable() : observed(growth, latest),
    };
  });
}

export function summarize(
  source: Summary["source"],
  dates: string[],
  accounts: Account[],
) {
  const daily = source === "youtube_daily";
  const points = dates.map((date, i) => ({
    date,
    ...aggregateMetrics(
      accounts.map((a) => a.points[i]),
      daily,
    ),
  }));
  const valid = points.filter((p) => p.value !== null);
  const value = daily
    ? aggregateMetrics(points, false)
    : (points.at(-1) ?? unavailable());
  const summary: Summary = {
    source,
    total: value.value,
    days: valid.length,
    ...coverage(
      valid.map((p) => p.date),
      [value.collectedAt],
    ),
    ...(!daily
      ? { videoCount: accounts.reduce((n, a) => n + (a.videoCount ?? 0), 0) }
      : {}),
  };
  return {
    points,
    value,
    summary,
    change: aggregateMetrics(
      accounts.map((a) => a.change),
      true,
    ),
  };
}
