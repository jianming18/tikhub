import { type Db, socialAccountMetricsDaily as snapshots } from "@tikhub/db";
import {
  accountMetricSchema,
  type InsightMetric,
  insightWindow,
  type trendQuerySchema,
  trendResultSchema,
  utcDay,
  utcDays,
} from "@tikhub/shared";
import { and, gte, inArray, lt, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { localActivity } from "./activity.js";
import type { CacheService } from "./cache.service.js";
import {
  aggregateMetrics,
  endPointDelta,
  metricStatus,
  snapshotMetric,
  unavailable,
} from "./metrics.js";
import { insightAccounts } from "./scope.js";
import { dailyLikes, summarize, syncedViews } from "./supplemental-trends.js";

export const accountColumns = {
  followers: "followerCount",
  views: "totalViews",
  likes: "totalLikes",
  video_count: "videoCount",
} as const;

export function accountSnapshots(
  db: Db,
  ids: string[],
  to: string,
  from: string,
) {
  const t = snapshots;
  const scope = inArray(t.socialAccountId, ids);
  // The latest pre-window sample carries the failure reason. Valid baselines can be older and differ by metric.
  const dates = Object.values(accountColumns).map(
    (column) =>
      sql`max(${t.metricDate}) filter(where ${t[column]} is not null)`,
  );
  const baseline = sql`(${t.socialAccountId},${t.metricDate}) in (
  select ${t.socialAccountId},unnest(array[max(${t.metricDate}),${sql.join(dates, sql`,`)}])
  from ${t} where ${scope} and ${t.metricDate}<${from} group by ${t.socialAccountId})`;
  return db
    .select()
    .from(t)
    .where(
      and(scope, lt(t.metricDate, to), or(gte(t.metricDate, from), baseline)),
    );
}

export async function getTrends(
  cache: CacheService,
  db: Db,
  owner: string,
  query: z.output<typeof trendQuerySchema>,
) {
  const window = insightWindow(query, Number.parseInt(query.range ?? "7d", 10));
  const accounts = await insightAccounts(db, owner, query);
  const { accountEnds, series, deltas } = await cache.cached(
    owner,
    ["trends-v2", accounts, window, query],
    180,
    trendResultSchema.pick({
      accountEnds: true,
      series: true,
      deltas: true,
    }),
    async () => {
      const snapshots = await accountSnapshots(
        db,
        accounts.map(({ id }) => id),
        window.to,
        window.from,
      );
      const byAccount = Map.groupBy(snapshots, (row) => row.socialAccountId);
      const indexed = new Map(
        snapshots.map((row) => [
          `${row.socialAccountId}:${row.metricDate}`,
          row,
        ]),
      );
      const groups = Map.groupBy(accounts, (account) => account.platform);
      const dates = utcDays(window.from, window.to);
      const metrics = query.metrics ?? accountMetricSchema.options;
      const [likes, views] = await Promise.all([
        groups.has("youtube") && metrics.includes("likes")
          ? dailyLikes(
              db,
              groups.get("youtube")?.map((a) => a.id) ?? [],
              window,
              dates,
            )
          : undefined,
        groups.has("tiktok") && metrics.includes("views")
          ? syncedViews(
              db,
              query.scope === "all" ? null : owner,
              groups.get("tiktok")?.map((a) => a.id) ?? [],
              window,
              dates,
            )
          : undefined,
      ]);
      type Result = z.output<typeof trendResultSchema>;
      const series: Result["series"] = [];
      const deltas: Result["deltas"] = [];
      const accountEnds: NonNullable<Result["accountEnds"]> = [];
      const socialAccountId = query.socialAccountId ?? null;
      for (const [platform, members] of groups) {
        for (const metric of metrics) {
          const scope = { platform, socialAccountId, metric };
          const data =
            platform === "youtube" && metric === "likes"
              ? likes
              : platform === "tiktok" && metric === "views"
                ? views
                : undefined;
          if (data) {
            const source =
              platform === "youtube" ? "youtube_daily" : "tiktok_videos";
            const result = summarize(source, dates, data);
            series.push({
              ...scope,
              points: result.points,
              summary: result.summary,
            });
            if (query.accounts)
              data.forEach((account, i) => {
                const { summary, value, change } = summarize(source, dates, [
                  account,
                ]);
                accountEnds.push({
                  socialAccountId: members[i].id,
                  metric,
                  value,
                  change,
                  summary,
                });
              });
            deltas.push({ ...scope, value: result.change });
            continue;
          }
          series.push({
            ...scope,
            points: dates.map((date) => {
              const values = members.map((account): InsightMetric => {
                const row = indexed.get(`${account.id}:${date}`);
                if (
                  !row &&
                  account.lastSyncFailedAt &&
                  utcDay(account.lastSyncFailedAt) === date
                )
                  return unavailable(
                    metricStatus.sync_failed,
                    account.lastSyncFailedAt,
                  );
                return snapshotMetric(
                  row,
                  metric,
                  row?.[accountColumns[metric]],
                );
              });
              return { date, ...aggregateMetrics(values, true) };
            }),
          });

          const comparisons = members.map(({ id }) =>
            endPointDelta(
              byAccount.get(id) ?? [],
              window.from,
              window.to,
              (row) => snapshotMetric(row, metric, row[accountColumns[metric]]),
              (row) => row[accountColumns[metric]],
            ),
          );
          if (query.accounts) {
            members.forEach(({ id }, index) => {
              const row = indexed.get(`${id}:${dates.at(-1)}`);
              accountEnds.push({
                socialAccountId: id,
                metric,
                value: snapshotMetric(
                  row,
                  metric,
                  row?.[accountColumns[metric]],
                ),
                change: comparisons[index]?.metric ?? unavailable(),
              });
            });
          }
          // A platform total requires the same eligible accounts and comparable UTC endpoints.
          const first = comparisons[0]?.dates.join(":");
          const compatible =
            first &&
            comparisons.every(({ dates }) => dates.join(":") === first);
          const value = compatible
            ? aggregateMetrics(
                comparisons.map(({ metric }) => metric),
                true,
              )
            : aggregateMetrics(
                comparisons.map(({ metric }) =>
                  metric.status === metricStatus.available
                    ? unavailable()
                    : metric,
                ),
                true,
              );
          deltas.push({ ...scope, value });
        }
      }
      return {
        accountEnds: query.accounts ? accountEnds : undefined,
        series,
        deltas,
      };
    },
  );
  const activity = query.activity
    ? await localActivity(
        db,
        query.scope === "all" ? null : owner,
        accounts.map((a) => a.id),
        window,
        query.timeZone ?? "UTC",
        !!query.accounts,
      )
    : undefined;
  return {
    ...window,
    analytics: activity ? { activity } : undefined,
    accountEnds,
    series,
    deltas,
  };
}
