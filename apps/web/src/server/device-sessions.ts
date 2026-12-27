import { sessions, type Transaction } from "@tikhub/db";
import { eq } from "drizzle-orm";
import { webRedis } from "./redis";
export function revokeSessions(tx: Transaction, owner: string) {
  return tx
    .delete(sessions)
    .where(eq(sessions.userId, owner))
    .returning({ token: sessions.token });
}

export async function clearSessionCache(
  owner: string,
  rows: { token: string }[],
) {
  if (!rows.length) return;
  const { storage } = webRedis();
  await Promise.all([
    storage.delete(`active-sessions-${owner}`),
    ...rows.map((row) => storage.delete(row.token)),
  ]);
}
