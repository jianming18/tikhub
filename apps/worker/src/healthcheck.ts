import { readFile } from "node:fs/promises";
import process from "node:process";
import { closeDb, getDb, workerHeartbeats } from "@tikhub/db";
import { workerHeartbeatStatusSchema } from "@tikhub/shared";
import { parseDatabaseEnv } from "@tikhub/shared/server";
import { and, eq, sql } from "drizzle-orm";

try {
  const workerId = (await readFile("/tmp/tikhub-worker-id", "utf8")).trim();
  const db = getDb({
    connectionString: parseDatabaseEnv().DATABASE_URL,
    connectionTimeoutMillis: 4000,
    statement_timeout: 4000,
  });
  const [heartbeat] = await db
    .select({ id: workerHeartbeats.workerId })
    .from(workerHeartbeats)
    .where(
      and(
        eq(workerHeartbeats.workerId, workerId),
        eq(workerHeartbeats.status, workerHeartbeatStatusSchema.enum.running),
        sql`${workerHeartbeats.lastHeartbeatAt} > now() - interval '90 seconds'`,
      ),
    );
  if (!heartbeat) process.exitCode = 1;
} catch {
  process.exitCode = 1;
} finally {
  await closeDb();
}
