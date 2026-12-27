import { randomUUID } from "node:crypto";
import { publishBatches, publishRecords } from "@tikhub/db";
import {
  type PublishRetry,
  platformSchema,
  publishStatusSchema,
} from "@tikhub/shared";
import { and, eq } from "drizzle-orm";
import { webDb } from "./database";
import { creatorFor } from "./publish-creator";
import {
  confirmEnqueue,
  enqueueTarget,
  expectTarget,
  ownedTarget,
  readSource,
  readTarget,
  targetValues,
  toTarget,
  touchBatch,
} from "./publish-target-data";
import {
  draftInput,
  missingTarget,
  targetConflict,
} from "./publish-target-validation";
import { lockUser } from "./quota";
import { auditDelegation, resourceOwner } from "./resource-owner";

const state = publishStatusSchema.enum;

export async function retryTarget(
  actor: string,
  id: string,
  input: PublishRetry,
) {
  const owner = await resourceOwner(actor, publishRecords, id);
  const [before] = await readTarget(webDb(), owner, id);
  const info =
    before?.platform === platformSchema.enum.tiktok &&
    before.status === state.failed
      ? await creatorFor(owner, before.socialAccountId)
      : undefined;
  return webDb().transaction(async (tx) => {
    const user = await lockUser(tx, owner);
    const [prior] = await readTarget(tx, owner, id, true);
    if (!prior) throw missingTarget();
    const [retry] = await tx
      .select({ id: publishRecords.id })
      .from(publishRecords)
      .where(
        and(eq(publishRecords.userId, owner), eq(publishRecords.retryOfId, id)),
      );
    if (retry) throw targetConflict(prior, retry.id);
    const row = expectTarget(prior, input.expectedVersion, state.failed);
    const source = await readSource(
      tx,
      owner,
      row.mediaFileId,
      row.socialAccountId,
      true,
    );
    const edit = draftInput(row.platform, input);
    const target = {
      ...toTarget(row),
      ...edit,
      scheduledAt: edit.scheduledAt?.toISOString() ?? null,
    };
    const queued = await confirmEnqueue(
      tx,
      owner,
      user.tierId,
      target,
      source,
      info,
    );
    const batchId = row.batchId ?? randomUUID();
    if (!row.batchId) {
      await tx.insert(publishBatches).values({ id: batchId, userId: owner });
      await tx
        .update(publishRecords)
        .set({ batchId })
        .where(ownedTarget(owner, id));
    }
    const [record] = await tx
      .insert(publishRecords)
      .values({
        ...targetValues(edit),
        ...queued,
        id: randomUUID(),
        batchId,
        userId: owner,
        mediaFileId: row.mediaFileId,
        socialAccountId: row.socialAccountId,
        platform: row.platform,
        retryOfId: id,
      })
      .returning();
    await auditDelegation(
      tx,
      actor,
      owner,
      "retry_publication",
      "publication",
      id,
    );
    await enqueueTarget(tx, record, queued.scheduledAt);
    await touchBatch(tx, owner, batchId, queued.updatedAt);
    return { target: toTarget(record) };
  });
}
