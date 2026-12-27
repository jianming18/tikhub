import {
  getDb,
  quotaTiers,
  systemSettings,
  type Transaction,
  users,
} from "@tikhub/db";
import {
  registrationSettingsSchema,
  schedulerRuntimeSchema,
  userRoleSchema,
} from "@tikhub/shared";
import { eq, sql } from "drizzle-orm";
import { loadServerEnv } from "./env";

export function webDb() {
  loadServerEnv();
  return getDb();
}

type DbReader = Pick<ReturnType<typeof webDb>, "select">;

export async function isInitialized(db: DbReader = webDb()) {
  const [admin] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, userRoleSchema.enum.admin))
    .limit(1);
  return Boolean(admin);
}

export async function readSetting(
  key:
    | "site"
    | "site_availability"
    | "public_contact"
    | "storage_policy"
    | "auth"
    | "smtp"
    | "ai"
    | "scheduler"
    | "platform_tiktok"
    | "platform_youtube",
) {
  const [setting] = await webDb()
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, key))
    .limit(1);
  return setting;
}

export async function registrationEnabled() {
  const setting = await readSetting("auth");
  return setting
    ? registrationSettingsSchema.parse(setting.valueJson).registrationEnabled
    : true;
}

export async function defaultTierId(db: DbReader = webDb()) {
  const [tier] = await db
    .select({ id: quotaTiers.id })
    .from(quotaTiers)
    .where(eq(quotaTiers.isDefault, true))
    .limit(1);
  return tier?.id;
}

export async function findUserByEmail(email: string) {
  const [user] = await webDb()
    .select({ id: users.id, status: users.status })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  return user;
}

export async function readSchedulingPolicy() {
  return schedulerRuntimeSchema.parse(
    (await readSetting("scheduler"))?.valueJson ?? {},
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
