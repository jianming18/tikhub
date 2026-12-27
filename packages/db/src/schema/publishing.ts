import {
  coverStatusSchema,
  platformSchema,
  publishStatusSchema,
  tiktokPublishEventSchema,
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
  text,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { users } from "./auth.js";
import { auditTimestamps, enumValues, instant } from "./columns.js";
import { socialAccounts } from "./social.js";
import { mediaFiles } from "./storage.js";

const draft = publishStatusSchema.enum.draft;

export const publishBatches = pgTable(
  "publish_batches",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    ...auditTimestamps(),
  },
  (table) => [
    unique("publish_batches_user_id_id_key").on(table.userId, table.id),
    index("publish_batches_user_updated_idx").on(
      table.userId,
      table.updatedAt.desc(),
      table.id.desc(),
    ),
  ],
);

export const publishRecords = pgTable(
  "publish_records",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    batchId: text("batch_id"),
    socialAccountId: text("social_account_id")
      .notNull()
      .references(() => socialAccounts.id, { onDelete: "cascade" }),
    mediaFileId: text("media_file_id")
      .notNull()
      .references(() => mediaFiles.id, { onDelete: "restrict" }),
    platform: text("platform")
      .$type<(typeof platformSchema.options)[number]>()
      .notNull(),
    caption: text("caption"),
    hashtags: jsonb("hashtags").$type<string[]>(),
    title: text("title"),
    description: text("description"),
    tags: jsonb("tags").$type<string[]>(),
    platformParams: jsonb("platform_params")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    status: text("status")
      .$type<(typeof publishStatusSchema.options)[number]>()
      .default(publishStatusSchema.enum.queued)
      .notNull(),
    scheduledAt: instant("scheduled_at"),
    scheduleTimeZone: text("schedule_time_zone"),
    quotaDate: date("quota_utc_date", { mode: "string" }),
    version: integer("version").default(1).notNull(),
    retryOfId: text("retry_of_id"),
    coverStatus:
      text("cover_status").$type<(typeof coverStatusSchema.options)[number]>(),
    platformUnavailable: boolean("platform_unavailable")
      .notNull()
      .default(false),
    platformPostId: text("platform_post_id"),
    platformPostUrl: text("platform_post_url"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    submissionCompletedAt: instant("submission_completed_at"),
    publishedAt: instant("published_at"),
    ...auditTimestamps(),
  },
  (table) => [
    foreignKey({
      name: "publish_records_owned_batch_fk",
      columns: [table.userId, table.batchId],
      foreignColumns: [publishBatches.userId, publishBatches.id],
    }),
    check(
      "publish_cover_status",
      enumValues(table.coverStatus, coverStatusSchema.options),
    ),
    index("publish_platform_post_idx")
      .on(table.platform, table.platformPostId)
      .where(sql`${table.platformPostId} is not null`),
    index("publish_cover_lookup_idx").on(
      sql`(${table.platformParams} #>> '{youtube,coverFileId}')`,
    ),
    unique("publish_records_owned_account_id_key").on(
      table.userId,
      table.socialAccountId,
      table.id,
    ),
    unique("publish_records_retry_scope_key").on(
      table.id,
      table.userId,
      table.batchId,
      table.mediaFileId,
      table.socialAccountId,
    ),
    foreignKey({
      name: "publish_records_retry_scope_fk",
      columns: [
        table.retryOfId,
        table.userId,
        table.batchId,
        table.mediaFileId,
        table.socialAccountId,
      ],
      foreignColumns: [
        table.id,
        table.userId,
        table.batchId,
        table.mediaFileId,
        table.socialAccountId,
      ],
    }),
    check(
      "publish_records_retry_batch_check",
      sql`${table.retryOfId} is null or ${table.batchId} is not null`,
    ),
    check(
      "publish_records_quota_utc_date_check",
      sql`
      (${table.status} = ${draft} and ${table.quotaDate} is null)
      or (${table.status} <> ${draft} and ${table.scheduledAt} is not null
        and ${table.quotaDate} is not null
        and ${table.quotaDate} = (${table.scheduledAt} at time zone 'UTC')::date)
    `.inlineParams(),
    ),
    check(
      "publish_records_platform_check",
      enumValues(table.platform, platformSchema.options),
    ),
    check(
      "publish_records_status_check",
      enumValues(table.status, publishStatusSchema.options),
    ),
    index("publish_records_user_quota_date_status_idx").on(
      table.userId,
      table.quotaDate,
      table.status,
    ),
    index("publish_records_user_batch_id_idx").on(
      table.userId,
      table.batchId,
      table.id,
    ),
    uniqueIndex("publish_records_initial_target_idx")
      .on(table.batchId, table.mediaFileId, table.socialAccountId)
      .where(sql`${table.retryOfId} is null`),
    uniqueIndex("publish_records_retry_of_idx")
      .on(table.retryOfId)
      .where(sql`${table.retryOfId} is not null`),
    index("publish_records_history_idx").on(
      table.userId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index("publish_records_recent_idx").on(
      table.userId,
      sql`(coalesce(${table.publishedAt}, ${table.updatedAt})) desc`,
      table.id.desc(),
    ),
    index("publish_records_media_account_idx").on(
      table.userId,
      table.mediaFileId,
      table.socialAccountId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index("publish_records_queued_reads_idx")
      .on(table.scheduledAt, table.mediaFileId)
      .where(
        sql`${table.status} = ${publishStatusSchema.enum.queued}`.inlineParams(),
      ),
    index("publish_records_calendar_idx")
      .on(table.userId, table.scheduledAt, table.id)
      .where(sql`${table.status} <> ${draft}`.inlineParams()),
    index("publish_records_draft_list_idx")
      .on(table.userId, table.updatedAt.desc(), table.id.desc())
      .where(sql`${table.status} = ${draft}`.inlineParams()),
    index("publish_records_manual_review_idx")
      .on(table.status, table.updatedAt)
      .where(
        sql`${table.status} = ${publishStatusSchema.enum.manual_review}`.inlineParams(),
      ),
  ],
);

export const tiktokPublishEvents = pgTable(
  "tiktok_publish_events",
  {
    publishRecordId: text("publish_record_id")
      .notNull()
      .references(() => publishRecords.id, { onDelete: "cascade" }),
    event: text("event")
      .$type<(typeof tiktokPublishEventSchema.options)[number]>()
      .notNull(),
    occurredAt: instant("occurred_at").notNull(),
    receivedAt: instant("received_at").defaultNow().notNull(),
    pollAdvanced: boolean("poll_advanced").default(false).notNull(),
  },
  (t) => [
    unique("tiktok_event_record_key").on(t.publishRecordId, t.event),
    check(
      "tiktok_publish_event_type",
      enumValues(t.event, tiktokPublishEventSchema.options),
    ),
  ],
);
