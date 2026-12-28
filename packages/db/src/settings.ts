import {
  registrationSettingsSchema,
  schedulerRuntimeSchema,
  userRoleSchema,
} from "@tikhub/shared";
import { eq, sql } from "drizzle-orm";
import { type Db, getDb } from "./client.js";
import type { Transaction } from "./queue.js";
import { quotaTiers, systemSettings, users } from "./schema/index.js";

type DbReader = Pick<Db, "select">;

export type SettingKey =
  | "site"
  | "site_availability"
  | "public_contact"
  | "storage_policy"
  | "auth"
  | "smtp"
  | "ai"
  | "scheduler"
  | "platform_tiktok"
  | "platform_youtube";

export async function isInitialized(db: DbReader = getDb()) {
  const [admin] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, userRoleSchema.enum.admin))
    .limit(1);
  return Boolean(admin);
}

export async function readSetting(key: SettingKey, db: DbReader = getDb()) {
  const [setting] = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, key))
    .limit(1);
  return setting;
}

export async function registrationEnabled(db: DbReader = getDb()) {
  const setting = await readSetting("auth", db);
  return setting
    ? registrationSettingsSchema.parse(setting.valueJson).registrationEnabled
    : true;
}

export async function defaultTierId(db: DbReader = getDb()) {
  const [tier] = await db
    .select({ id: quotaTiers.id })
    .from(quotaTiers)
    .where(eq(quotaTiers.isDefault, true))
    .limit(1);
  return tier?.id;
}

export async function findUserByEmail(email: string, db: DbReader = getDb()) {
  const [user] = await db
    .select({ id: users.id, status: users.status })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  return user;
}

export async function readSchedulingPolicy(db: DbReader = getDb()) {
  return schedulerRuntimeSchema.parse(
    (await readSetting("scheduler", db))?.valueJson ?? {},
  );
}

export function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

export async function readLockedSetting(
  tx: Transaction,
  key: (typeof systemSettings.$inferSelect)["key"],
  lock?: "update",
) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}),671814)`);
  const query = tx
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, key));
  const [row] = await (lock ? query.for(lock) : query);
  return row;
}
