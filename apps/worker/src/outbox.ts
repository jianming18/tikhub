import { randomUUID } from "node:crypto";
import { type Db, jobState, jobs } from "@tikhub/db";
import type { createQueues } from "@tikhub/queue";
import { and, eq, inArray, sql } from "drizzle-orm";

export async function dispatch(
  db: Db,
  queues: ReturnType<typeof createQueues>,
) {
  const owner = randomUUID();
  const batch = await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(
          eq(jobs.status, jobState.queued),
          sql`${jobs.dispatchAfter}<=now()`,
        ),
      )
      .orderBy(jobs.dispatchAfter, jobs.id)
      .limit(100)
      .for("update", { skipLocked: true });
    if (!rows.length) return [];
    return tx
      .update(jobs)
      .set({
        dispatchOwner: owner,
        dispatchAfter: sql`now()+interval '30 seconds'`,
        dispatchAttempts: sql`${jobs.dispatchAttempts}+1`,
      })
      .where(
        inArray(
          jobs.id,
          rows.map((row) => row.id),
        ),
      )
      .returning({
        id: jobs.id,
        type: jobs.type,
        deliveryId: jobs.deliveryId,
        delay: sql<number>`extract(epoch from (${jobs.runAt}-now()))*1000`,
      });
  });
  // No Redis calls while holding PostgreSQL row locks. A partial batch can replay the same delivery IDs.
  await Promise.all(
    batch.map(({ id, type, deliveryId, delay }) =>
      queues.send(type, { id, deliveryId }, Math.ceil(Number(delay))),
    ),
  );
  if (batch.length)
    await db
      .update(jobs)
      .set({
        dispatchOwner: null,
        dispatchedAt: sql`coalesce(${jobs.dispatchedAt},now())`,
        dispatchAfter: sql`greatest(${jobs.runAt},now())+interval '60 seconds'`,
      })
      .where(
        and(eq(jobs.dispatchOwner, owner), eq(jobs.status, jobState.queued)),
      );
  return batch.length;
}
