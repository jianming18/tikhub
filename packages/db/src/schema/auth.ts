import { userRoleSchema, userStatusSchema } from "@tikhub/shared";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import {
  auditTimestamps,
  enumValues,
  exactBigint,
  instant,
} from "./columns.js";

export const quotaTiers = pgTable(
  "quota_tiers",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull().unique(),
    isDefault: boolean("is_default").default(false).notNull(),
    maxAccounts: integer("max_accounts").notNull(),
    maxDailyPublishes: integer("max_daily_publishes").notNull(),
    maxStorageBytes: exactBigint("max_storage_bytes").notNull(),
    maxFileSizeBytes: exactBigint("max_file_size_bytes").notNull(),
    ...auditTimestamps(),
  },
  (table) => [
    check(
      "quota_tiers_capacity_check",
      sql`${table.maxFileSizeBytes} > 0 AND ${table.maxFileSizeBytes} <= ${table.maxStorageBytes}`,
    ),
    uniqueIndex("quota_tiers_single_default_idx")
      .on(table.isDefault)
      .where(sql`${table.isDefault} = true`),
  ],
);

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull().unique(),
    termsVersion: text("terms_version"),
    privacyVersion: text("privacy_version"),
    policiesAcceptedAt: instant("policies_accepted_at"),
    emailVerified: boolean("email_verified").default(false).notNull(),
    name: text("name").notNull(),
    image: text("image"),
    role: text("role")
      .$type<(typeof userRoleSchema.options)[number]>()
      .default(userRoleSchema.enum.user)
      .notNull(),
    status: text("status")
      .$type<(typeof userStatusSchema.options)[number]>()
      .default(userStatusSchema.enum.active)
      .notNull(),
    tierId: text("tier_id").references(() => quotaTiers.id, {
      onDelete: "restrict",
    }),
    storageWarningSince: instant("storage_warning_since"),
    lastActiveAt: instant("last_active_at"),
    ...auditTimestamps(),
  },
  (table) => [
    check("users_role_check", enumValues(table.role, userRoleSchema.options)),
    check(
      "users_status_check",
      enumValues(table.status, userStatusSchema.options),
    ),
    check(
      "users_role_tier_check",
      sql`(${table.role} = ${userRoleSchema.enum.admin}) = (${table.tierId} IS NULL)`.inlineParams(),
    ),
    uniqueIndex("users_single_admin_idx")
      .on(table.role)
      .where(sql`${table.role} = ${userRoleSchema.enum.admin}`.inlineParams()),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: instant("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    ...auditTimestamps(),
  },
  (table) => [
    index("sessions_user_id_idx").on(table.userId),
    index("sessions_user_activity_idx").on(
      table.userId,
      table.updatedAt.desc(),
      table.id.desc(),
    ),
  ],
);

export const authAccounts = pgTable(
  "auth_accounts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    password: text("password"),
    // Better Auth validates these core fields even with email/password as its sole provider.
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: instant("access_token_expires_at"),
    refreshTokenExpiresAt: instant("refresh_token_expires_at"),
    scope: text("scope"),
    ...auditTimestamps(),
  },
  (table) => [
    index("auth_accounts_user_id_idx").on(table.userId),
    check(
      "auth_accounts_credentials_only_check",
      sql`
    ${table.providerId} = 'credential'
    AND ${table.accessToken} IS NULL AND ${table.refreshToken} IS NULL
    AND ${table.idToken} IS NULL AND ${table.accessTokenExpiresAt} IS NULL
    AND ${table.refreshTokenExpiresAt} IS NULL AND ${table.scope} IS NULL
  `,
    ),
  ],
);

export const verifications = pgTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: instant("expires_at").notNull(),
    ...auditTimestamps(),
  },
  (table) => [index("verifications_identifier_idx").on(table.identifier)],
);
