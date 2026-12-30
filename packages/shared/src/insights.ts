import { z } from "zod";
import {
  jobStatusSchema,
  jobTypeSchema,
  platformSchema,
  publishStatusSchema,
} from "./enums.js";
import { accountProfileSchema, timezoneSchema } from "./governance.js";
import { paginationLimits } from "./limits.js";
import { notificationStatusSchema } from "./personal-settings.js";
import {
  platformEndpointSchema,
  platformTrafficSchema,
} from "./platform-traffic.js";
import { resourceOwnerSchema, socialAccountSchema } from "./workspace.js";

import { youtubeWebhookMetricsSchema } from "./youtube-webhook.js";

export const utcDaySchema = z.iso.date();
const dayMs = 86_400_000;
export const utcDay = (date = new Date()) => date.toISOString().slice(0, 10);
export const utcHourStart = (date = new Date()) => {
  const hour = new Date(date);
  hour.setUTCMinutes(0, 0, 0);
  return hour;
};
export const utcHour = (date = new Date()) => utcHourStart(date).toISOString();
export const shiftDay = (date: string, days: number) =>
  utcDay(new Date(Date.parse(date) + days * dayMs));
// Monday of the UTC week that contains `date` (YYYY-MM-DD).
export const weekStartOf = (date: string) =>
  shiftDay(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));

export function utcDays(from: string, to: string): string[] {
  const dates: string[] = [];
  for (let day = from; day < to; day = shiftDay(day, 1)) dates.push(day);
  return dates;
}

const dayFields = {
  from: utcDaySchema.optional(),
  to: utcDaySchema.optional(),
};
type Dates = { from?: string; to?: string };
function validDates({ from, to }: Dates) {
  if (!from && !to) return true;
  if (!from || !to) return false;
  const length = Date.parse(to) - Date.parse(from);
  return length > 0 && length <= 90 * dayMs;
}
export function insightWindow(input: Dates, days = 7, includeToday = false) {
  const to = input.to ?? shiftDay(utcDay(), Number(includeToday));
  return { from: input.from ?? shiftDay(to, -days), to };
}
export const analyticsAccountSchema = socialAccountSchema
  .pick({
    id: true,
    platform: true,
    displayName: true,
    username: true,
    avatarUrl: true,
    status: true,
    lastSyncedAt: true,
  })
  .extend({
    profile: accountProfileSchema.pick({ alias: true }),
    owner: resourceOwnerSchema,
  });
export const analyticsAccountListSchema = z.array(analyticsAccountSchema);
export type AnalyticsAccount = z.infer<typeof analyticsAccountSchema>;
const analyticsScope = { scope: z.literal("all").optional() };
const scope = {
  platform: platformSchema.optional(),
  socialAccountId: z.string().min(1).optional(),
};
const pages = {
  page: z.coerce
    .number()
    .int()
    .min(paginationLimits.firstPage)
    .max(1_000_000)
    .default(paginationLimits.firstPage),
  pageSize: z.coerce
    .number()
    .int()
    .min(paginationLimits.minSize)
    .max(paginationLimits.maxSize)
    .default(paginationLimits.defaultSize),
};
export const kpiStatusSchema = z.enum([
  "available",
  "platform_unavailable",
  "sync_failed",
  "insufficient_snapshots",
]);
export const storedKpiStatusSchema = kpiStatusSchema.exclude([
  "insufficient_snapshots",
]);
export const accountMetricSchema = z.enum([
  "followers",
  "views",
  "likes",
  "video_count",
]);
export const videoMetricSchema = z.enum(["views", "likes", "comments"]);
export const insightRangeSchema = z.enum(["7d", "30d", "90d"]);
export const trendQuerySchema = z
  .object({
    ...scope,
    ...analyticsScope,
    ...dayFields,
    range: insightRangeSchema.optional(),
    timeZone: timezoneSchema.optional(),
    accounts: z.literal("end").optional(),
    activity: z.literal("1").optional(),
    metrics: z
      .string()
      .transform((value) => [...new Set(value.split(","))])
      .pipe(z.array(accountMetricSchema).min(1))
      .optional(),
  })
  .refine((value) => validDates(value) && !(value.range && value.from));
export const videoRankSchema = z.enum([
  ...videoMetricSchema.options,
  "shares",
  "rate",
  "growth",
]);
const videoFilters = {
  ...scope,
  ...analyticsScope,
  ...dayFields,
  rankBy: videoRankSchema.optional(),
};
function validVideoDates(
  value: Dates & { rankBy?: z.output<typeof videoRankSchema> },
) {
  return (
    validDates(value) &&
    (value.rankBy !== videoRankSchema.enum.growth || !!value.from)
  );
}
export const videoQuerySchema = z
  .object({ ...videoFilters, ...pages })
  .refine(validVideoDates);
export const videoExportQuerySchema = z
  .strictObject(videoFilters)
  .refine(validVideoDates);
export const insightDatesSchema = z
  .object({ ...dayFields, ...analyticsScope })
  .refine(validDates);
export const weeklyQuerySchema = z.object({
  ...scope,
  ...analyticsScope,
  weekStart: utcDaySchema.refine((value) => weekStartOf(value) === value),
});
export const weeklyExportQuerySchema = weeklyQuerySchema.strict();
export const storageMetricsQuerySchema = z
  .object({ ...dayFields, storageNodeId: z.string().min(1).optional() })
  .refine(validDates);

const nullableId = z.string().nullable();
const instant = z.iso.datetime().nullable();
const insightMetricValueSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal(kpiStatusSchema.enum.available),
    value: z.number(),
    collectedAt: instant,
  }),
  z.object({
    status: kpiStatusSchema.exclude(["available"]),
    value: z.null(),
    collectedAt: instant,
  }),
]);
const coverage = z.object({
  availableFrom: utcDaySchema.nullable(),
  availableTo: utcDaySchema.nullable(),
  lastSyncedAt: instant,
});
const window = { from: utcDaySchema, to: utcDaySchema };
const scopeResult = { platform: platformSchema, socialAccountId: nullableId };
const summary = coverage
  .extend({
    source: z.enum(["youtube_daily", "tiktok_videos"]),
    total: z.number().nullable(),
    days: z.int().nonnegative(),
    videoCount: z.int().nonnegative().optional(),
  })
  .optional();
const seriesItem = <T extends z.ZodType>(metric: T) =>
  z.object({
    ...scopeResult,
    metric,
    points: z.array(
      z.intersection(
        z.object({ date: utcDaySchema }),
        insightMetricValueSchema,
      ),
    ),
  });
const percentage = z.number().min(0).max(100);
const analyticsSchema = z.object({
  activity: z
    .object({
      timeZone: timezoneSchema,
      sampleCount: z.int().positive(),
      slots: z
        .array(
          z.object({
            day: z.int().min(0).max(6),
            hour: z.int().min(0).max(23),
            count: z.int().positive(),
            titles: z.array(z.string()).max(5),
          }),
        )
        .max(168)
        .optional(),
      days: z.array(z.array(percentage.nullable()).length(24)).length(7),
    })
    .optional(),
});
export type Analytics = z.infer<typeof analyticsSchema>;
export const youtubeAnalyticsScope =
  "https://www.googleapis.com/auth/yt-analytics.readonly";
const dailyCount = z.int().nonnegative().max(2147483647);
export const youtubeDailyRowSchema = z.object({
  reportDate: utcDaySchema,
  views: dailyCount,
  minutes: dailyCount,
  gained: dailyCount,
  lost: dailyCount,
  likes: dailyCount,
  comments: dailyCount,
  shares: dailyCount,
});
export const trendResultSchema = z.object({
  accountEnds: z
    .array(
      z.object({
        socialAccountId: z.string(),
        metric: accountMetricSchema,
        summary,
        value: insightMetricValueSchema,
        change: insightMetricValueSchema,
      }),
    )
    .optional(),
  analytics: analyticsSchema.optional(),
  ...window,
  series: z.array(seriesItem(accountMetricSchema).extend({ summary })),
  deltas: z.array(
    z.object({
      ...scopeResult,
      metric: accountMetricSchema,
      value: insightMetricValueSchema,
    }),
  ),
});
const scheduledPublication = z.object({
  kind: z.literal("upcoming"),
  publishRecordId: z.string(),
  socialAccountId: z.string(),
  mediaFileId: nullableId,
  status: publishStatusSchema,
  scheduledAt: instant,
  updatedAt: z.iso.datetime(),
});
const insightPagination = z.object({
  page: z.number(),
  pageSize: z.number(),
  total: z.number(),
  totalPages: z.number(),
});
export const platformVideoDetailsSchema = z.object({
  description: z.string().nullable(),
  coverUrl: z.url({ protocol: /^https$/ }).nullable(),
  shareUrl: z.url({ protocol: /^https$/ }).nullable(),
  durationSeconds: z.int().nonnegative().nullable(),
  width: z.int().positive().nullable(),
  height: z.int().positive().nullable(),
  isAigc: z.boolean().nullable(),
});
export type PlatformVideoDetails = z.infer<typeof platformVideoDetailsSchema>;

export const publicationTimeSourceSchema = z.enum(["platform", "site"]);
export function publicationTimes(
  platformPublishedAt: string | null,
  confirmedAt: string | null,
) {
  const source = publicationTimeSourceSchema.enum;
  return {
    platformPublishedAt,
    confirmedAt,
    publishedAt: platformPublishedAt ?? confirmedAt,
    publishedAtSource: platformPublishedAt
      ? source.platform
      : confirmedAt
        ? source.site
        : null,
  };
}
const videoSummarySchema = z.object({
  viewChange: z.number().optional(),
  platformPublishedAt: instant,
  confirmedAt: instant,
  publishedAt: instant,
  publishedAtSource: publicationTimeSourceSchema.nullable(),
  cover: z.string().startsWith("/preview/").optional(),
  shares: z.int().nonnegative().nullable(),
  sharesStatus: kpiStatusSchema,
  ...scopeResult,
  socialAccountId: z.string(),
  platformVideoId: z.string(),
  mediaFileId: nullableId,
  publishRecordId: nullableId,
  platformUrl: z.url().nullable(),
  platformDetails: platformVideoDetailsSchema.nullish(),
  title: nullableId,
  metrics: z.record(videoMetricSchema, insightMetricValueSchema),
  dataStatus: kpiStatusSchema,
  lastCollectedAt: instant,
});
export const videosResultSchema = z.object({
  items: z.array(videoSummarySchema),
  pagination: insightPagination,
});
export const videoDetailSchema = z.object({
  ...window,
  video: videoSummarySchema,
  series: z.array(seriesItem(videoMetricSchema)),
  deltas: z.record(videoMetricSchema, insightMetricValueSchema),
  coverage,
});
export const weeklyResultSchema = z.object({
  ...window,
  groups: z.array(
    z.object({
      ...scopeResult,
      publishedCount: z.number(),
      failedCount: z.number(),
      manualReviewCount: z.number(),
      coverage,
      videoDeltas: z.record(
        videoMetricSchema,
        z.intersection(
          insightMetricValueSchema,
          z.object({
            eligibleCount: z.number(),
            observedCount: z.number(),
            missingCounts: z.record(
              kpiStatusSchema.exclude(["available"]),
              z.number(),
            ),
          }),
        ),
      ),
      accountDeltas: z.record(accountMetricSchema, insightMetricValueSchema),
      topVideos: z.array(videoSummarySchema),
      nextScheduled: z.array(scheduledPublication),
    }),
  ),
  unusedMedia: z.array(z.object({ id: z.string(), name: z.string() })),
});
export type InsightMetric = z.infer<typeof insightMetricValueSchema>;
export type InsightScope = z.infer<typeof videoQuerySchema>;
export type VideoSummary = z.infer<typeof videoSummarySchema>;

export const adminAlertTypeSchema = z.enum([
  "auth_rate_limited",
  "webhook_signature_failed",
  "worker_offline",
  "queue_backlog",
  "redis_unavailable",
  "outbox_backlog",
  "storage_unhealthy",
  "cleanup_consecutive_failures",
]);
export const auditActionSchema = z.enum([
  "update_account",
  "pause_account",
  "resume_account",
  "sync_account",
  "unlink_account",
  "upload_media",
  "organize_media",
  "upload_cover",
  "create_publication",
  "edit_publication",
  "reschedule_publication",
  "cancel_publication",
  "retry_publication",
  "update_site_settings",
  "create_quota_tier",
  "update_quota_tier",
  "delete_quota_tier",
  "update_user",
  "delete_user",
  "create_storage_node",
  "update_storage_node",
  "delete_storage_node",
  "recalibrate_storage",
  "request_r2_sync",
  "delete_media",
  "update_alert_subscription",
  "resolve_manual_review",
  "retry_media_cleanup",
]);
export const alertThresholdKeys = {
  auth_rate_limited: "blockedAttempts",
  webhook_signature_failed: "invalidSignatures",
  worker_offline: "seconds",
  queue_backlog: "readyJobs",
  redis_unavailable: "offlineInstances",
  outbox_backlog: "seconds",
  storage_unhealthy: "consecutiveFailures",
  cleanup_consecutive_failures: "consecutiveFailures",
} as const;
export type AdminAlertType = z.infer<typeof adminAlertTypeSchema>;
export const DEFAULT_ALERT_COOLDOWN_SECONDS = 14400;
export const defaultAlertThresholds = {
  auth_rate_limited: { [alertThresholdKeys.auth_rate_limited]: 3 },
  webhook_signature_failed: {
    [alertThresholdKeys.webhook_signature_failed]: 3,
  },
  worker_offline: { [alertThresholdKeys.worker_offline]: 180 },
  queue_backlog: { [alertThresholdKeys.queue_backlog]: 20 },
  redis_unavailable: { [alertThresholdKeys.redis_unavailable]: 1 },
  outbox_backlog: { [alertThresholdKeys.outbox_backlog]: 180 },
  storage_unhealthy: { [alertThresholdKeys.storage_unhealthy]: 3 },
  cleanup_consecutive_failures: {
    [alertThresholdKeys.cleanup_consecutive_failures]: 3,
  },
} as const satisfies {
  [K in AdminAlertType]: Record<(typeof alertThresholdKeys)[K], number>;
};
const positive = z.int().positive().max(2_147_483_647);
export const redisAlertSubjectSchema = z.enum([
  "redis-core",
  "redis-cache",
  "redis-both",
]);
const threshold = z
  .partialRecord(
    z.enum([
      "seconds",
      "readyJobs",
      "offlineInstances",
      "consecutiveFailures",
      "blockedAttempts",
      "invalidSignatures",
    ]),
    positive,
  )
  .refine(
    ({ offlineInstances }) =>
      offlineInstances === undefined || offlineInstances <= 2,
    { path: ["offlineInstances"] },
  );
export const alertInputSchema = z.strictObject({
  enabled: z.boolean(),
  threshold,
  cooldownSeconds: positive,
});
export const alertSubscriptionSchema = z.object({
  alertType: adminAlertTypeSchema,
  enabled: z.boolean(),
  threshold: threshold.nullable(),
  cooldownSeconds: positive.nullable(),
  updatedAt: instant,
});
export const alertSubscriptionsSchema = z.object({
  items: z.array(alertSubscriptionSchema),
});
export const auditTargetSchema = z.enum([
  "setting",
  "quota_tier",
  "user",
  "storage_node",
  "storage",
  "media",
  "alert_subscription",
  "publish_record",
]);
export const auditResultSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      actorUserId: z.string(),
      actionType: auditActionSchema,
      targetType: z.string(),
      targetId: nullableId,
      changeSummary: z.record(
        z.string(),
        z.union([
          z.boolean(),
          z.string(),
          z.number(),
          z.array(z.string()),
          z.null(),
        ]),
      ),
      createdAt: z.iso.datetime(),
    }),
  ),
  pagination: insightPagination,
});
const overviewCount = z.int().nonnegative();
const alertEventSchema = z.object({
  id: z.string(),
  alertType: adminAlertTypeSchema,
  subjectKey: z.string(),
  observedValue: z.number(),
  threshold,
  triggeredAt: z.iso.datetime(),
  resolvedAt: instant,
  deliveryStatus: notificationStatusSchema,
  sentAt: instant,
  lastErrorCode: nullableId,
});

export const webhookOutcomeSchema = z.enum([
  "processed",
  "failed",
  "duplicate",
  "ignored",
  "invalidSignature",
  "rejected",
]);
export const webhookProcessingSchema = z.object({
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  platforms: z.record(
    platformSchema,
    z.object({
      counts: z.record(webhookOutcomeSchema, overviewCount),
      successRate: z.number().min(0).max(1).nullable(),
    }),
  ),
});
export const platformMetricsSchema = z.object({
  youtubeWebhook: youtubeWebhookMetricsSchema,
  traffic: z.record(
    platformSchema,
    platformTrafficSchema.pick({ requests: true }),
  ),
  authorized: z.record(platformSchema, overviewCount),
});
export const storageMetricsResultSchema = z.object({
  uploadsToday: z
    .object({
      videos: overviewCount,
      bytes: overviewCount,
      partial: z.boolean(),
    })
    .nullable(),
  daily: z.array(
    z.object({
      date: utcDaySchema,
      storageNodeId: z.string(),
      usedBytes: overviewCount,
    }),
  ),
});
export const adminOverviewSchema = z.object({
  totalUsers: overviewCount,
  daily: z
    .array(
      z.object({
        date: utcDaySchema,
        registrations: overviewCount,
        activeUsers: overviewCount.nullable(),
      }),
    )
    .length(7),
});

export const adminJobSchema = z.object({
  id: z.string().min(1),
  type: jobTypeSchema,
  status: jobStatusSchema,
  payload: z.record(z.string(), z.string()),
  dedupeKey: z.string().nullable(),
  attempts: overviewCount,
  maxAttempts: z.int().positive(),
  runAt: z.iso.datetime(),
  lockedAt: instant,
  lockedUntil: instant,
  lockedBy: z.string().nullable(),
  lastError: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

export const adminLogLevelSchema = z.enum(["all", "info", "warn", "error"]);
export const adminLogEntryLevelSchema = adminLogLevelSchema.exclude(["all"]);
export const clientErrorSchema = z.strictObject({
  code: z.enum([
    "NETWORK",
    "TIMEOUT",
    "VALIDATION",
    "CLIENT_ERROR",
    "INVALID_RESPONSE",
  ]),
  page: z.enum([
    "overview",
    "accounts",
    "publish",
    "media",
    "calendar",
    "settings",
    "admin",
    "auth",
    "other",
  ]),
});
export const adminLogKindSchema = z.enum([
  "web",
  "all",
  "job",
  "platform",
  "alert",
  "audit",
]);
export type AdminLogKind = z.infer<typeof adminLogKindSchema>;
const adminLogFilters = z.strictObject({
  kind: adminLogKindSchema.default("all"),
  level: adminLogLevelSchema.default("all"),
  ...dayFields,
  q: z.string().trim().max(120).optional(),
});
export const adminLogsExportQuerySchema = adminLogFilters.refine(validDates);
export const adminLogsQuerySchema = adminLogFilters
  .extend(pages)
  .refine(validDates);
const logBase = z.object({ id: z.string(), timestamp: z.iso.datetime() });
export const adminLogItemSchema = z.discriminatedUnion("kind", [
  logBase.extend({
    kind: z.literal("web"),
    level: adminLogEntryLevelSchema.exclude(["info"]),
    label: z.string(),
    target: z.string(),
    summary: z.string(),
  }),
  logBase.extend({
    kind: z.literal("job"),
    level: z.literal("error"),
    label: jobTypeSchema,
    target: z.string(),
    summary: adminJobSchema.extend({
      status: z.literal(jobStatusSchema.enum.failed),
    }),
  }),
  logBase.extend({
    kind: z.literal("platform"),
    level: adminLogEntryLevelSchema.exclude(["info"]),
    platform: platformSchema,
    endpoint: platformEndpointSchema,
    label: z.enum(["rate_limited", "auth_error"]),
    target: z.string(),
    summary: z.string(),
  }),
  logBase.extend({
    kind: z.literal("alert"),
    level: adminLogEntryLevelSchema.exclude(["info"]),
    label: adminAlertTypeSchema,
    target: z.string(),
    status: z.enum(["resolved", "unresolved"]),
    summary: alertEventSchema,
  }),
  logBase.extend({
    kind: z.literal("audit"),
    level: z.literal("info"),
    label: auditActionSchema,
    target: nullableId,
    summary: auditResultSchema.shape.items.element,
  }),
]);
export const adminLogsResultSchema = z.object({
  counts: z.record(adminLogLevelSchema, z.int().nonnegative()),
  items: z.array(adminLogItemSchema),
  pagination: insightPagination,
});
export type AdminLogItem = z.output<typeof adminLogItemSchema>;
export type AdminLogsQuery = z.output<typeof adminLogsQuerySchema>;
export type AdminLogsResult = z.output<typeof adminLogsResultSchema>;
