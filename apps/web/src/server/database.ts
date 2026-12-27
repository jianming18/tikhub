import type { systemSettings } from "@tikhub/db";
import {
  isInitialized as checkInitialized,
  escapeLike,
  findUserByEmail as findUser,
  getDb,
  defaultTierId as readDefaultTierId,
  readLockedSetting as readLocked,
  registrationEnabled as readRegistrationEnabled,
  readSchedulingPolicy as readScheduler,
  readSetting as readStoredSetting,
  type Transaction,
} from "@tikhub/db";
import { loadServerEnv } from "./env";

export function webDb() {
  loadServerEnv();
  return getDb();
}

type DbReader = Pick<ReturnType<typeof webDb>, "select">;
type SettingKey =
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

export async function isInitialized(db: DbReader = webDb()) {
  return checkInitialized(db);
}

export async function readSetting(key: SettingKey, db: DbReader = webDb()) {
  return readStoredSetting(key, db);
}

export async function registrationEnabled(db: DbReader = webDb()) {
  return readRegistrationEnabled(db);
}

export async function defaultTierId(db: DbReader = webDb()) {
  return readDefaultTierId(db);
}

export async function findUserByEmail(email: string, db: DbReader = webDb()) {
  return findUser(email, db);
}

export async function readSchedulingPolicy(db: DbReader = webDb()) {
  return readScheduler(db);
}

export { escapeLike };

export async function readLockedSetting(
  tx: Transaction,
  key: (typeof systemSettings.$inferSelect)["key"],
  lock?: "update",
) {
  return readLocked(tx, key, lock);
}
