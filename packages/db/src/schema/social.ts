import {
  type PlatformProfile,
  platformSchema,
  socialAccountStatusSchema,
  storedKpiStatusSchema,
} from "@tikhub/shared";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
} from "drizzle-orm/pg-core";
import { users } from "./auth.js";
import { accountGroups } from "./collections.js";
import {
  auditTimestamps,
  enumValues,
  exactBigint,
  instant,
} from "./columns.js";

const metricColumns = () => ({
  followerCount: exactBigint("follower_count"),
  totalViews: exactBigint("total_views"),
  totalLikes: exactBigint("total_likes"),
  videoCount: exactBigint("video_count"),
});

export const socialAccounts = pgTable(
  "social_accounts",
  {
    id: text("id").primaryKey(),
    paused: boolean("paused").default(false).notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    groupId: text("group_id"),
    alias: text("alias"),
    notes: text("notes"),
    platformProfile: jsonb("platform_profile").$type<PlatformProfile>(),
    videoCursor: text("video_cursor"),
    grantedScopes: jsonb("granted_scopes").$type<string[]>(),
    platform: text("platform")
      .$type<(typeof platformSchema.options)[number]>()
      .notNull(),
    platformAccountId: text("platform_account_id").notNull(),
    username: text("username").notNull(),
    displayName: text("display_name").notNull(),
    avatarUrl: text("avatar_url"),
    status: text("status")
      .$type<(typeof socialAccountStatusSchema.options)[number]>()
      .default(socialAccountStatusSchema.enum.active)
      .notNull(),
    accessTokenEncrypted: text("access_token_encrypted").notNull(),
    refreshTokenEncrypted: text("refresh_token_encrypted"),
    tokenExpiresAt: instant("token_expires_at"),
    ...metricColumns(),
    nextAuthorizationCheckAt: instant("next_authorization_check_at")
      .default(sql`now() + interval '1 day'`)
      .notNull(),
    nextSyncAt: instant("next_sync_at"),
    lastSyncedAt: instant("last_synced_at"),
    lastSyncFailedAt: instant("last_sync_failed_at"),
    lastSyncError: text("last_sync_error"),
    ...auditTimestamps(),
  },
  (table) => [
    // PostgreSQL column-specific SET NULL is recorded in the SQL migration.
    foreignKey({
      name: "social_accounts_owned_group_fk",
      columns: [table.userId, table.groupId],
      foreignColumns: [accountGroups.userId, accountGroups.id],
    }).onDelete("set null"),
    unique("social_accounts_user_id_platform_key").on(
      table.userId,
      table.id,
      table.platform,
    ),
    index("social_accounts_user_group_idx").on(
      table.userId,
      table.groupId,
      table.id,
    ),
    check(
      "social_accounts_platform_check",
      enumValues(table.platform, platformSchema.options),
    ),
    check(
      "social_accounts_status_check",
      enumValues(table.status, socialAccountStatusSchema.options),
    ),
    unique("social_accounts_user_platform_account_key").on(
      table.userId,
      table.platform,
      table.platformAccountId,
    ),
    index("social_accounts_authorization_check_idx").on(
      table.status,
      table.nextAuthorizationCheckAt,
    ),
    index("social_accounts_sync_idx")
      .on(table.status, table.nextSyncAt)
      .where(
        sql`${table.status} = ${socialAccountStatusSchema.enum.active}`.inlineParams(),
      ),
  ],
);

export const socialAccountMetricsDaily = pgTable(
  "social_account_metrics_daily",
  {
    id: text("id").primaryKey(),
    socialAccountId: text("social_account_id")
      .notNull()
      .references(() => socialAccounts.id, { onDelete: "cascade" }),
    collectedAt: instant("collected_at").defaultNow().notNull(),
    dataStatus: text("data_status").default("platform_unavailable").notNull(),
    metricStates: jsonb("metric_states")
      .$type<Record<string, string>>()
      .default({
        followers: "platform_unavailable",
        views: "platform_unavailable",
        likes: "platform_unavailable",
        video_count: "platform_unavailable",
      })
      .notNull(),
    metricDate: date("metric_date", { mode: "string" }).notNull(),
    ...metricColumns(),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (table) => [
    check(
      "account_snapshot_status",
      enumValues(table.dataStatus, storedKpiStatusSchema.options),
    ),
    ...(
      [
        ["followers", table.followerCount],
        ["views", table.totalViews],
        ["likes", table.totalLikes],
        ["video_count", table.videoCount],
      ] as const
    ).map(([key, column]) =>
      check(
        `account_snapshot_${key}_state`,
        sql`coalesce(${table.metricStates}->>${key} in ('available','platform_unavailable','sync_failed'), false) and ((${column} is not null) = (${table.metricStates}->>${key} = 'available')) and (${column} is null or (${column} >= 0 and ${table.dataStatus} = 'available'))`.inlineParams(),
      ),
    ),
    unique("social_account_metrics_daily_account_date_key").on(
      table.socialAccountId,
      table.metricDate,
    ),
  ],
);

export const socialAccountViewsHourly = pgTable(
  "social_account_views_hourly",
  {
    socialAccountId: text("social_account_id")
      .notNull()
      .references(() => socialAccounts.id, { onDelete: "cascade" }),
    hourStart: instant("hour_start").notNull(),
    views: exactBigint("views").notNull(),
    collectedAt: instant("collected_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.socialAccountId, table.hourStart] }),
    index("account_views_hourly_hour_idx").on(table.hourStart),
    check("account_views_hourly_nonnegative", sql`${table.views} >= 0`),
  ],
);

export const youtubeSubscriptions = pgTable(
  "youtube_subscriptions",
  {
    socialAccountId: text("social_account_id")
      .primaryKey()
      .references(() => socialAccounts.id, { onDelete: "cascade" }),
    callbackId: text("callback_id").notNull().unique(),
    channelId: text("channel_id").notNull(),
    origin: text("origin").notNull(),
    secretEncrypted: text("secret_encrypted").notNull(),
    nextAttemptAt: instant("next_attempt_at").notNull(),
    pendingUntil: instant("pending_until"),
    expiresAt: instant("expires_at"),
    lastReceivedAt: instant("last_received_at"),
    lastEntryAt: instant("last_entry_at"),
  },
  (t) => [index("youtube_subscription_due_idx").on(t.nextAttemptAt)],
);
