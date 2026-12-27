import {
  type Db,
  jobState,
  jobs,
  jobType,
  nextDelivery,
  publishRecords,
  recordMetricEvents,
  type Transaction,
  taskExecutions,
} from "@tikhub/db";
import { type Delivery, publishStatusSchema } from "@tikhub/shared";
import { and, asc, eq, inArray, notExists, sql } from "drizzle-orm";

export type Job = typeof jobs.$inferSelect;
const publication = publishStatusSchema.enum;
const lease = sql`now() + interval '120 seconds'`;

export function claim(
  db: Db,
  worker: string,
  types: Job["type"][],
  limit: number,
  delivery?: Delivery,
) {
  if (limit <= 0) return Promise.resolve([]);
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(
          eq(jobs.status, jobState.queued),
          delivery
            ? and(
                eq(jobs.id, delivery.id),
                eq(jobs.deliveryId, delivery.deliveryId),
              )
            : undefined,
          inArray(jobs.type, types),
          sql`${jobs.runAt} <= now()`,
          notExists(
            tx
              .select({ id: publishRecords.id })
              .from(publishRecords)
              .where(
                and(
                  inArray(jobs.type, [
                    jobType.publish_video,
                    jobType.poll_publish_status,
                  ]),
                  eq(
                    publishRecords.id,
                    sql`${jobs.payload}->>'publishRecordId'`,
                  ),
                  eq(publishRecords.status, publication.draft),
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(jobs.runAt), asc(jobs.id))
      .limit(limit)
      // Skipping a targeted row during dispatch acknowledgement would consume its only message until redelivery.
      .for("update", delivery ? {} : { skipLocked: true });
    if (!rows.length) return [];
    const claimed = await tx
      .update(jobs)
      .set({
        status: jobState.running,
        dispatchOwner: null,
        dispatchedAt: sql`coalesce(${jobs.dispatchedAt},now())`,
        lockedBy: worker,
        lockedAt: sql`now()`,
        lockedUntil: lease,
        attempts: sql`${jobs.attempts}+1`,
        updatedAt: sql`now()`,
      })
      .where(
        inArray(
          jobs.id,
          rows.map(({ id }) => id),
        ),
      )
      .returning();
    await tx.insert(taskExecutions).values(
      claimed.map((job) => ({
        jobId: job.id,
        deliveryId: job.deliveryId,
        workerId: worker,
        attempt: job.attempts,
      })),
    );
    await recordMetricEvents(
      tx,
      claimed
        .filter((job) => job.attempts === 1)
        .map((job) => ({
          metric: "queue_wait",
          dimensionKey: job.type,
          eventKey: job.id,
          occurredAt: job.lockedAt ?? new Date(),
          value: BigInt(
            Math.max(
              0,
              (job.lockedAt?.getTime() ?? job.runAt.getTime()) -
                job.runAt.getTime(),
            ),
          ),
        })),
    );
    return claimed;
  });
}

function owns(job: Job) {
  return and(
    eq(jobs.id, job.id),
    eq(jobs.deliveryId, job.deliveryId),
    eq(jobs.status, jobState.running),
    eq(jobs.lockedBy, job.lockedBy ?? ""),
    eq(jobs.attempts, job.attempts),
    sql`${jobs.lockedUntil} > now()`,
  );
}

export async function renew(db: Db, job: Job) {
  const rows = await db
    .update(jobs)
    .set({ lockedUntil: lease })
    .where(owns(job))
    .returning({ id: jobs.id });
  return rows.length > 0;
}

export function withLease<T>(
  db: Db,
  job: Job,
  run: (tx: Transaction) => Promise<T>,
) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(owns(job))
      .for("update");
    if (row) return run(tx);
  });
}

export async function settle(
  tx: Transaction,
  job: Job,
  status: Job["status"],
  error: string | null = null,
  delay = 0,
  payload?: Job["payload"],
) {
  await tx
    .update(taskExecutions)
    .set({ endedAt: sql`now()`, result: status, error })
    .where(
      and(
        eq(taskExecutions.jobId, job.id),
        eq(taskExecutions.deliveryId, job.deliveryId),
      ),
    );
  return tx
    .update(jobs)
    .set({
      ...(status === jobState.queued ? nextDelivery() : {}),
      status,
      payload,
      lastError: error,
      lockedAt: null,
      lockedBy: null,
      lockedUntil: null,
      updatedAt: sql`now()`,
      runAt: delay ? sql`now() + make_interval(secs => ${delay})` : job.runAt,
    })
    .where(eq(jobs.id, job.id));
}

export function payloadId(job: Job, key: string) {
  const value = job.payload[key];
  return typeof value === "string" ? value : "";
}

export async function releaseUnstarted(tx: Transaction, job: Job) {
  await settle(tx, job, jobState.queued);
  await tx
    .update(jobs)
    .set({ attempts: sql`${jobs.attempts} - 1` })
    .where(eq(jobs.id, job.id));
}
