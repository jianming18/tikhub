import { createHash } from "node:crypto";
import {
  platformSchema,
  socialAccountStatusSchema,
  WORKER_FAILURE_CODES,
} from "@tikhub/shared";
import { decryptSecret } from "@tikhub/shared/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "./client.js";
import { enqueue, jobState, jobType, type Transaction } from "./queue.js";
import {
  jobs,
  youtubeRevocations as pending,
  socialAccounts,
} from "./schema/index.js";

const channelKey = (channel: string) =>
  createHash("sha256").update(channel).digest("hex");

export async function youtubeRevocationPending(
  tx: Transaction,
  channel: string,
) {
  const [row] = await tx
    .select({ id: pending.jobId })
    .from(pending)
    .where(eq(pending.channelKey, channelKey(channel)))
    .limit(1);
  return !!row;
}

// Delete and capture the very same credential version, including any just-committed token rotation.
export async function detachAccounts(
  tx: Transaction,
  owner: string,
  accountId?: string,
) {
  const removed = await tx
    .delete(socialAccounts)
    .where(
      and(
        eq(socialAccounts.userId, owner),
        accountId ? eq(socialAccounts.id, accountId) : undefined,
      ),
    )
    .returning({
      platform: socialAccounts.platform,
      channel: socialAccounts.platformAccountId,
      status: socialAccounts.status,
      refresh: socialAccounts.refreshTokenEncrypted,
      access: socialAccounts.accessTokenEncrypted,
    });
  const ids: string[] = [];
  for (const account of removed) {
    if (
      account.platform !== platformSchema.enum.youtube ||
      account.status !== socialAccountStatusSchema.enum.active
    )
      continue;
    const [job] = await enqueue(tx, {
      type: jobType.revoke_youtube,
      payload: {},
      maxAttempts: 300,
      runAt: new Date(Date.now() + 30000),
    });
    if (!job) throw new Error("Missing revocation job");
    await tx.insert(pending).values({
      jobId: job.id,
      channelKey: channelKey(account.channel),
      tokenEncrypted: account.refresh ?? account.access,
    });
    ids.push(job.id);
  }
  return ids;
}

// Web attempts immediately after commit. A delayed outbox delivery covers crashes and retries.
// Never hold a PostgreSQL connection across the Google request.
export async function attemptYoutubeRevocation(
  db: Db,
  id: string,
  master: string,
  send: (token: string) => Promise<void>,
) {
  const [row] = await db
    .update(pending)
    .set({
      leasedUntil: sql`date_trunc('milliseconds',now())+interval '30 seconds'`,
    })
    .where(
      and(
        eq(pending.jobId, id),
        sql`${pending.expiresAt}>now()`,
        sql`(${pending.leasedUntil} is null or ${pending.leasedUntil}<=now())`,
      ),
    )
    .returning({
      encrypted: pending.tokenEncrypted,
      lease: pending.leasedUntil,
    });
  if (!row?.lease) {
    const [waiting] = await db
      .select({ id: pending.jobId })
      .from(pending)
      .where(eq(pending.jobId, id));
    if (waiting) throw new Error("Revocation unavailable");
    return;
  }
  await send(decryptSecret(row.encrypted, master));
  await db
    .delete(pending)
    .where(and(eq(pending.jobId, id), eq(pending.leasedUntil, row.lease)));
}

export async function expireYoutubeRevocations(db: Db) {
  await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .innerJoin(pending, eq(jobs.id, pending.jobId))
      .where(
        and(
          sql`${jobs.status} <> ${jobState.running}`,
          sql`${pending.expiresAt} <= now()`,
          sql`(${pending.leasedUntil} is null or ${pending.leasedUntil}<=now())`,
        ),
      )
      .limit(100)
      .for("update", { skipLocked: true });
    if (!rows.length) return;
    const ids = rows.map(({ id }) => id);
    await tx
      .update(jobs)
      .set({
        status: jobState.failed,
        lastError: WORKER_FAILURE_CODES.TASK_EXECUTION_FAILED,
        updatedAt: sql`now()`,
      })
      .where(and(inArray(jobs.id, ids), eq(jobs.status, jobState.queued)));
    await tx.delete(pending).where(inArray(pending.jobId, ids));
  });
}
