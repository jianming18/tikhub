import {
  type AdminAlertType,
  adminAlertTypeSchema,
  auditActionSchema,
  notificationStatusSchema,
  type Platform,
  type PlatformSample,
  type PlatformVideoDetails,
  platformEndpointSchema,
  platformOutcomeSchema,
  platformSchema,
  storedKpiStatusSchema,
} from "@tikhub/shared";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { users } from "./auth.js";
import { enumValues, exactBigint, instant } from "./columns.js";
import { publishRecords } from "./publishing.js";
import { socialAccounts } from "./social.js";
import { mediaFiles } from "./storage.js";

export const youtubeDailyReports = pgTable(
  "youtube_daily_reports",
  {
    socialAccountId: text("social_account_id")
      .notNull()
      .references(() => socialAccounts.id, { onDelete: "cascade" }),
    reportDate: date("report_date").notNull(),
    views: integer("views").notNull(),
    minutes: integer("minutes").notNull(),
    gained: integer("gained").notNull(),
    lost: integer("lost").notNull(),
    likes: integer("likes").notNull(),
    comments: integer("comments").notNull(),
    shares: integer("shares").notNull(),
    collectedAt: instant("collected_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.socialAccountId, t.reportDate] }),
    index("youtube_report_expiry_idx").on(t.collectedAt),
  ],
);

export const videoPerformanceSnapshots = pgTable(
  "video_performance_snapshots",
  {
    userId: text("user_id").notNull(),
    platform: text("platform").$type<Platform>().notNull(),
    socialAccountId: text("social_account_id").notNull(),
    platformVideoId: text("platform_video_id").notNull(),
    mediaFileId: text("media_file_id"),
    publishRecordId: text("publish_record_id"),
    metricDate: date("metric_date").notNull(),
    collectedAt: instant("collected_at").notNull(),
    viewCount: exactBigint("view_count"),
    likeCount: exactBigint("like_count"),
    shareCount: exactBigint("share_count"),
    platformDetails: jsonb("platform_details").$type<PlatformVideoDetails>(),
    platformTitle: text("platform_title"),
    platformPublishedAt: instant("platform_published_at"),
    commentCount: exactBigint("comment_count"),
    dataStatus: text("data_status").notNull(),
    metricStates: jsonb("metric_states")
      .$type<Record<string, string>>()
      .notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.socialAccountId, t.platformVideoId, t.metricDate],
    }),
    foreignKey({
      name: "video_snapshot_account_fk",
      columns: [t.userId, t.socialAccountId, t.platform],
      foreignColumns: [
        socialAccounts.userId,
        socialAccounts.id,
        socialAccounts.platform,
      ],
    }).onDelete("cascade"),
    // Column-specific SET NULL is recorded in the SQL migration.
    foreignKey({
      name: "video_snapshot_media_fk",
      columns: [t.userId, t.mediaFileId],
      foreignColumns: [mediaFiles.userId, mediaFiles.id],
    }).onDelete("set null"),
    foreignKey({
      name: "video_snapshot_publish_fk",
      columns: [t.userId, t.socialAccountId, t.publishRecordId],
      foreignColumns: [
        publishRecords.userId,
        publishRecords.socialAccountId,
        publishRecords.id,
      ],
    }).onDelete("set null"),
    index("video_snapshot_scope_idx").on(
      t.userId,
      t.platform,
      t.metricDate.desc(),
      t.socialAccountId,
      t.platformVideoId,
    ),
    index("video_snapshot_media_idx")
      .on(t.userId, t.mediaFileId)
      .where(sql`${t.mediaFileId} is not null`),
    index("video_snapshot_publish_idx")
      .on(t.userId, t.socialAccountId, t.publishRecordId)
      .where(sql`${t.publishRecordId} is not null`),
    check(
      "video_snapshot_platform",
      enumValues(t.platform, platformSchema.options),
    ),
    check(
      "video_snapshot_status",
      enumValues(t.dataStatus, storedKpiStatusSchema.options),
    ),
    check(
      "video_snapshot_utc_day",
      sql`${t.metricDate} = (${t.collectedAt} at time zone 'UTC')::date`,
    ),
    ...(
      [
        ["views", t.viewCount],
        ["likes", t.likeCount],
        ["comments", t.commentCount],
      ] as const
    ).map(([key, column]) =>
      check(
        `video_snapshot_${key}_state`,
        sql`coalesce(${t.metricStates}->>${key} in ('available','platform_unavailable','sync_failed'), false) and ((${column} is not null) = (${t.metricStates}->>${key} = 'available')) and (${column} is null or (${column} >= 0 and ${t.dataStatus} = 'available'))`.inlineParams(),
      ),
    ),
  ],
);

export const platformRequests = pgTable(
  "platform_requests",
  {
    id: text("id").primaryKey(),
    platform: text("platform").$type<Platform>().notNull(),
    socialAccountId: text("social_account_id").references(
      () => socialAccounts.id,
      { onDelete: "set null" },
    ),
    endpoint: text("endpoint").$type<PlatformSample["endpoint"]>().notNull(),
    outcome: text("outcome").$type<PlatformSample["outcome"]>().notNull(),
    occurredAt: instant("occurred_at").notNull(),
    elapsedMs: integer("elapsed_ms").notNull(),
  },
  (t) => [
    index("platform_requests_time_idx").on(t.occurredAt, t.platform),
    index("platform_requests_account_idx").on(t.socialAccountId, t.occurredAt),
    check(
      "platform_requests_platform",
      enumValues(t.platform, platformSchema.options),
    ),
    check(
      "platform_requests_endpoint",
      enumValues(t.endpoint, platformEndpointSchema.options),
    ),
    check(
      "platform_requests_outcome",
      enumValues(t.outcome, platformOutcomeSchema.options),
    ),
    check("platform_requests_duration", sql`${t.elapsedMs} >= 0`),
  ],
);

export const adminMetricEvents = pgTable(
  "admin_metric_events",
  {
    eventKey: text("event_key").notNull(),
    metric: text("metric").notNull(),
    dimensionKey: text("dimension_key").notNull(),
    occurredAt: instant("occurred_at").defaultNow().notNull(),
    value: exactBigint("value").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.metric, t.eventKey] }),
    index("admin_metric_events_period_idx").on(
      t.metric,
      t.occurredAt,
      t.dimensionKey,
    ),
    check("admin_metric_events_nonnegative", sql`${t.value} >= 0`),
  ],
);
export const adminStorageMetricsDaily = pgTable(
  "admin_storage_metrics_daily",
  {
    metricDate: date("metric_date").notNull(),
    storageNodeId: text("storage_node_id").notNull(),
    usedBytes: exactBigint("used_bytes").notNull(),
    collectedAt: instant("collected_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.metricDate, t.storageNodeId] }),
    check("admin_storage_metrics_nonnegative", sql`${t.usedBytes} >= 0`),
  ],
);
export const adminAlertSubscriptions = pgTable(
  "admin_alert_subscriptions",
  {
    adminUserId: text("admin_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    alertType: text("alert_type").$type<AdminAlertType>().notNull(),
    enabled: boolean("enabled").default(false).notNull(),
    threshold: jsonb("threshold").$type<Record<string, number>>().notNull(),
    cooldownSeconds: integer("cooldown_seconds").notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.adminUserId, t.alertType] }),
    check(
      "admin_subscription_type",
      enumValues(t.alertType, adminAlertTypeSchema.options),
    ),
    check("admin_subscription_cooldown", sql`${t.cooldownSeconds} > 0`),
  ],
);
export const adminAlertEvents = pgTable(
  "admin_alert_events",
  {
    id: text("id").primaryKey(),
    adminUserId: text("admin_user_id").notNull(),
    alertType: text("alert_type").$type<AdminAlertType>().notNull(),
    subjectKey: text("subject_key").notNull(),
    observedValue: exactBigint("observed_value").notNull(),
    thresholdSnapshot: jsonb("threshold_snapshot")
      .$type<Record<string, number>>()
      .notNull(),
    triggeredAt: instant("triggered_at").defaultNow().notNull(),
    resolvedAt: instant("resolved_at"),
    deliveryStatus: text("delivery_status")
      .$type<(typeof notificationStatusSchema.options)[number]>()
      .notNull(),
    attempts: integer("attempts").default(0).notNull(),
    deliveryUpdatedAt: instant("delivery_updated_at").defaultNow().notNull(),
    sentAt: instant("sent_at"),
    lastErrorCode: text("last_error_code"),
  },
  (t) => [
    foreignKey({
      columns: [t.adminUserId, t.alertType],
      foreignColumns: [
        adminAlertSubscriptions.adminUserId,
        adminAlertSubscriptions.alertType,
      ],
      name: "admin_alert_event_subscription_fk",
    }).onDelete("cascade"),
    uniqueIndex("admin_alert_event_open_idx")
      .on(t.adminUserId, t.alertType, t.subjectKey)
      .where(sql`${t.resolvedAt} is null`),
    index("admin_alert_event_history_idx").on(
      t.adminUserId,
      t.triggeredAt.desc(),
      t.id.desc(),
    ),
    check(
      "admin_alert_event_status",
      enumValues(t.deliveryStatus, notificationStatusSchema.options),
    ),
    check(
      "admin_alert_event_values",
      sql`${t.attempts} >= 0 and ${t.observedValue} >= 0`,
    ),
  ],
);
export const adminAuditLogs = pgTable(
  "admin_audit_logs",
  {
    id: text("id").primaryKey(),
    actorUserId: text("actor_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    actionType: text("action_type")
      .$type<(typeof auditActionSchema.options)[number]>()
      .notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id"),
    changeSummary: jsonb("change_summary")
      .$type<Record<string, boolean | string | number | string[] | null>>()
      .notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("admin_audit_history_idx").on(t.createdAt.desc(), t.id.desc()),
    index("admin_audit_actor_idx").on(
      t.actorUserId,
      t.actionType,
      t.createdAt.desc(),
    ),
    index("admin_audit_target_idx").on(
      t.targetType,
      t.targetId,
      t.createdAt.desc(),
    ),
    check(
      "admin_audit_action",
      enumValues(t.actionType, auditActionSchema.options),
    ),
  ],
);

export const webErrors = pgTable(
  "web_errors",
  {
    id: text("id").primaryKey(),
    occurredAt: instant("occurred_at").defaultNow().notNull(),
    label: text("label").notNull(),
    target: text("target").notNull(),
    level: text("level", { enum: ["warn", "error"] }).notNull(),
  },
  (t) => [index("web_errors_period_idx").on(t.occurredAt, t.id)],
);
