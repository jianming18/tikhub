import type { Db } from "@tikhub/db";

export const personalTestLockKey = 0x70657273;
export const insightsTestLockKey = 0x696e7369;
export const platformSettingsLockKey = 0x706c6174;

export async function lockTestDatabase(db: Db, key: number) {
  const client = await db.$client.connect();
  try {
    await client.query("select pg_advisory_lock($1::bigint)", [key]);
  } catch (error) {
    client.release();
    throw error;
  }
  return async () => {
    try {
      await client.query("select pg_advisory_unlock($1::bigint)", [key]);
    } finally {
      client.release();
    }
  };
}
