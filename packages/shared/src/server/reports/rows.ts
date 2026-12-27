import type { z } from "zod";
import {
  accountMetricSchema,
  type InsightMetric,
  kpiStatusSchema,
  type VideoSummary,
  videoMetricSchema,
  type weeklyResultSchema,
} from "../../insights.js";
import analytics from "../../messages/zh.analytics.json" with { type: "json" };
import insights from "../../messages/zh.insights.json" with { type: "json" };
import type { Publication } from "../../workspace.js";

const reportNames = {
  publish: "publish-records.csv",
  videos: "video-performance.csv",
  weekly: "weekly-report.csv",
};

type PublicationRow = Pick<
  Publication,
  | "id"
  | "mediaFileId"
  | "socialAccountId"
  | "platform"
  | "status"
  | "scheduledAt"
  | "publishedAt"
>;

export function publishCsv(records: PublicationRow[]) {
  return {
    name: reportNames.publish,
    headers: [
      "id",
      "media_file_id",
      "social_account_id",
      "platform",
      "status",
      "scheduled_at",
      "published_at",
    ],
    rows: records.map((row) => [
      row.id,
      row.mediaFileId,
      row.socialAccountId,
      row.platform,
      row.status,
      row.scheduledAt,
      row.publishedAt,
    ]),
  };
}

const videoMetrics = videoMetricSchema.options;
const accountMetrics = accountMetricSchema.options;
const missing = kpiStatusSchema.exclude(["available"]).options;

function metricHeaders(name: string) {
  return [name, `${name}状态`, `${name}采集时间 (UTC)`];
}

function metricCells(metric: InsightMetric) {
  return [
    metric.status === kpiStatusSchema.enum.available ? metric.value : null,
    metric.status,
    metric.collectedAt,
  ];
}

const videoLabels = {
  views: analytics.plays,
  likes: analytics.sort.likes,
  comments: analytics.sort.comments,
  shares: `累计${analytics.shares}`,
};

export function videosCsv(items: VideoSummary[]) {
  const growth = items.some((item) => item.viewChange != null);
  return {
    name: reportNames.videos,
    headers: [
      "账号编号",
      "平台视频编号",
      insights.platform,
      analytics.video,
      insights.dataStatus,
      "最近采集时间 (UTC)",
      ...[...videoMetrics, "shares" as const].flatMap((key) => {
        const label = videoLabels[key];
        return metricHeaders(label);
      }),
      "平台发布时间 (UTC)",
      "本站确认公开时间 (UTC)",
      "发布时间来源",
      ...(growth ? [analytics.growth] : []),
    ],
    rows: items.map((item) => [
      item.socialAccountId,
      item.platformVideoId,
      item.platform,
      item.title,
      item.dataStatus,
      item.lastCollectedAt,
      ...videoMetrics.flatMap((name) => metricCells(item.metrics[name])),
      item.sharesStatus === kpiStatusSchema.enum.available ? item.shares : null,
      item.sharesStatus,
      item.lastCollectedAt,
      item.platformPublishedAt,
      item.confirmedAt,
      item.publishedAtSource,
      ...(growth ? [item.viewChange ?? null] : []),
    ]),
  };
}

export function weeklyCsv(report: z.infer<typeof weeklyResultSchema>) {
  return {
    name: reportNames.weekly,
    headers: [
      insights.platform,
      "账号编号",
      "周开始日期 (UTC)",
      "周结束日期 (UTC，不含当天)",
      "已发布数",
      "发布失败数",
      "待复核数",
      "数据覆盖开始日期 (UTC)",
      "数据覆盖结束日期 (UTC)",
      "最近同步时间 (UTC)",
      ...videoMetrics.flatMap((name) => {
        const prefix = `作品${videoLabels[name]}`;
        return [
          ...metricHeaders(`${prefix}变化`),
          `${prefix}应统计作品数`,
          `${prefix}已统计作品数`,
          ...missing.map(
            (status) => `${prefix}${insights.states[status]}作品数`,
          ),
        ];
      }),
      ...accountMetrics.flatMap((name) =>
        metricHeaders(`账号${analytics.metric[name]}变化`),
      ),
    ],
    rows: report.groups.map((group) => [
      group.platform,
      group.socialAccountId,
      report.from,
      report.to,
      group.publishedCount,
      group.failedCount,
      group.manualReviewCount,
      group.coverage.availableFrom,
      group.coverage.availableTo,
      group.coverage.lastSyncedAt,
      ...videoMetrics.flatMap((name) => {
        const metric = group.videoDeltas[name];
        return [
          ...metricCells(metric),
          metric.eligibleCount,
          metric.observedCount,
          ...missing.map((status) => metric.missingCounts[status]),
        ];
      }),
      ...accountMetrics.flatMap((name) =>
        metricCells(group.accountDeltas[name]),
      ),
    ]),
  };
}
