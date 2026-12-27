import { and, eq, inArray } from "drizzle-orm";
import { jobState, type Transaction } from "./queue.js";
import { jobs } from "./schema/index.js";

export async function lockActiveJobs(tx: Transaction, keys: string[]) {
  if (!keys.length) return [];
  return tx
    .select()
    .from(jobs)
    .where(
      and(
        inArray(jobs.dedupeKey, keys),
        inArray(jobs.status, [jobState.queued, jobState.running]),
      ),
    )
    .orderBy(jobs.id)
    .for("update");
}

export async function cancelQueuedJobs(tx: Transaction, keys: string[]) {
  if (!keys.length) return;
  await tx
    .update(jobs)
    .set({ status: jobState.cancelled, updatedAt: new Date() })
    .where(
      and(inArray(jobs.dedupeKey, keys), eq(jobs.status, jobState.queued)),
    );
}
