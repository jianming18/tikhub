import { randomUUID } from "node:crypto";
import {
  createDb,
  jobState,
  jobs,
  jobType,
  nextDelivery,
  taskExecutions,
} from "@tikhub/db";
import { createQueues } from "@tikhub/queue";
import { parseRedisEnv } from "@tikhub/shared/server";
import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { dispatch } from "./outbox.js";
import { claim, settle, withLease } from "./queue.js";

const url = process.env.TIKHUB_OUTBOX_TEST_DATABASE_URL;
it.runIf(Boolean(url))(
  "rejects obsolete deliveries and settles a replay once with two BullMQ consumers",
  async () => {
    const db = createDb(url ?? "");
    const id = randomUUID();
    const config = { ...parseRedisEnv(), REDIS_KEY_PREFIX: id };
    const errors: string[] = [];
    const queues = [0, 1].map(() =>
      createQueues(config, () => errors.push("queue")),
    );
    const kind = jobType.sync_account;
    try {
      const [old] = await db
        .insert(jobs)
        .values({ id, type: kind, payload: {} })
        .returning();
      await db.update(jobs).set(nextDelivery()).where(eq(jobs.id, id));
      expect(await claim(db, "stale", [kind], 1, old)).toHaveLength(0);
      for (const [index, queue] of queues.entries())
        queue.consume(kind, 1, async (delivery) => {
          const [job] = await claim(db, String(index), [kind], 1, delivery);
          if (job)
            await withLease(db, job, (tx) =>
              settle(tx, job, jobState.succeeded),
            );
        });
      const result = await Promise.all(queues.map((q) => dispatch(db, q)));
      expect(result[0] + result[1]).toBe(1);
      const read = async () =>
        (await db.select().from(jobs).where(eq(jobs.id, id)))[0];
      await expect
        .poll(async () => (await read()).status, { timeout: 5000 })
        .toBe(jobState.succeeded);
      const row = await read();
      expect(await claim(db, "replay", [kind], 1, row)).toHaveLength(0);
      expect(
        await db
          .select()
          .from(taskExecutions)
          .where(eq(taskExecutions.jobId, id)),
      ).toMatchObject([{ attempt: 1, result: jobState.succeeded }]);
      expect(errors).toEqual([]);
    } finally {
      await Promise.all(queues.map((q) => q.close()));
      await db.delete(jobs).where(eq(jobs.id, id));
      await db.$client.end();
    }
  },
  15000,
);

it.runIf(Boolean(url))(
  "waits for a concurrent dispatch acknowledgement before claiming a delivery",
  async () => {
    const db = createDb(url ?? "");
    const id = randomUUID();
    const kind = jobType.sync_account;
    try {
      const [delivery] = await db
        .insert(jobs)
        .values({ id, type: kind, payload: {} })
        .returning();
      let pending: ReturnType<typeof claim> | undefined;
      await db.transaction(async (tx) => {
        await tx
          .update(jobs)
          .set({ dispatchedAt: new Date() })
          .where(eq(jobs.id, id));
        pending = claim(db, "consumer", [kind], 1, delivery);
        // Release the acknowledgement only after PostgreSQL sees the consumer waiting.
        await expect
          .poll(
            async () => {
              const result = await tx.execute(sql`
            select exists (
              select 1 from pg_locks
              where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))
            ) as waiting
          `);
              return result.rows[0].waiting;
            },
            { timeout: 2000 },
          )
          .toBe(true);
      });
      expect(await pending).toMatchObject([{ id, attempts: 1 }]);
      expect(await claim(db, "duplicate", [kind], 1, delivery)).toHaveLength(0);
    } finally {
      await db.delete(jobs).where(eq(jobs.id, id));
      await db.$client.end();
    }
  },
);
