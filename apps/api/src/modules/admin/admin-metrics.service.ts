import { Injectable } from "@nestjs/common";
import {
  missingTraffic,
  siteTraffic,
  socialAccounts,
  adminStorageMetricsDaily as storageDaily,
  storageNodes,
  users,
  youtubeWebhookMetrics,
} from "@tikhub/db";
import { cached } from "@tikhub/redis";
import {
  ApiFailure,
  adminOverviewSchema,
  ERROR_CODES,
  insightWindow,
  platformMetricsSchema,
  platformSchema,
  socialAccountStatusSchema,
  utcDay,
  utcDays,
  youtubeWebhookModeSchema,
} from "@tikhub/shared";
import { and, count, eq, gte, lt, sql } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";
import { RedisService } from "../../common/redis.service.js";
import { getApiEnv } from "../../config/env.js";

type Period = { from?: string; to?: string };
type Window = ReturnType<typeof insightWindow>;
type Event = {
  date: string;
  metric: string;
  total: string;
};

@Injectable()
export class AdminMetricsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
  ) {}

  private youtubeWebhookMode() {
    return (
      getApiEnv().YOUTUBE_WEBHOOK_MODE ?? youtubeWebhookModeSchema.enum.off
    );
  }

  private async events(window: Window, metrics: string[]) {
    const { rows } = await this.database.getDb().execute<Event>(sql`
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

  private sum(rows: Event[], metric: string) {
    const selected = rows.filter((event) => event.metric === metric);
    return selected.length
      ? selected.reduce((total, event) => total + Number(event.total), 0)
      : null;
  }

  private async uploadsToday(nodeId?: string) {
    const { from, to } = insightWindow({}, 1, true);
    const {
      rows: [row],
    } = await this.database.getDb().execute<{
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

  async storageMetrics(query: Period & { storageNodeId?: string }) {
    const db = this.database.getDb();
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
      this.uploadsToday(query.storageNodeId),
    ]);
    return { uploadsToday: uploads, daily };
  }

  private async youtubeWebhookMetrics() {
    return {
      ...(await youtubeWebhookMetrics(this.database.getDb())),
      mode: this.youtubeWebhookMode(),
    };
  }

  async platformMetrics() {
    const [youtubeWebhook, accounts, traffic] = await Promise.all([
      this.youtubeWebhookMetrics(),
      this.database
        .getDb()
        .select({ platform: socialAccounts.platform, total: count() })
        .from(socialAccounts)
        .where(eq(socialAccounts.status, socialAccountStatusSchema.enum.active))
        .groupBy(socialAccounts.platform),
      siteTraffic(this.database.getDb()),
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

  cachedAdminOverview() {
    return cached(
      this.redis.getAppRedis(),
      "admin",
      ["overview", utcDay()],
      15,
      adminOverviewSchema,
      () => this.adminOverview(),
    );
  }

  cachedPlatformMetrics() {
    return cached(
      this.redis.getAppRedis(),
      "admin",
      ["platforms", utcDay(), this.youtubeWebhookMode()],
      15,
      platformMetricsSchema,
      () => this.platformMetrics(),
    );
  }

  async adminOverview() {
    const window = insightWindow({}, 7, true);
    const [activity, signups, [{ totalUsers }]] = await Promise.all([
      this.events(window, ["active_user"]),
      this.database
        .getDb()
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
      this.database.getDb().select({ totalUsers: count() }).from(users),
    ]);
    const days = utcDays(window.from, window.to).map((date) => ({
      date,
      registrations:
        signups.find((row) => row.date === date)?.registrations ?? 0,
      activeUsers: this.sum(
        activity.filter((row) => row.date === date),
        "active_user",
      ),
    }));
    return adminOverviewSchema.parse({ daily: days, totalUsers });
  }
}
