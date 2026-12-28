import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import {
  auditDelegation,
  expectTarget,
  lockUser,
  ownedTarget,
  publishBatches,
  publishRecords,
  readTarget,
  resourceOwner,
  toTarget,
} from "@tikhub/db";
import {
  type PublishRetry,
  platformSchema,
  publishStatusSchema,
} from "@tikhub/shared";
import { and, eq } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";
import { PublishCreatorService } from "./publish-creator.service.js";
import {
  confirmEnqueue,
  enqueueTarget,
  readSource,
  targetValues,
  touchBatch,
} from "./publish-target-data.js";
import {
  draftInput,
  missingTarget,
  targetConflict,
} from "./publish-target-validation.js";

const state = publishStatusSchema.enum;

@Injectable()
export class PublishBatchesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly creator: PublishCreatorService,
  ) {}

  async retryTarget(actor: string, id: string, input: PublishRetry) {
    const db = this.database.getDb();
    const owner = await resourceOwner(actor, publishRecords, id, db);
    const [before] = await readTarget(db, owner, id);
    const info =
      before?.platform === platformSchema.enum.tiktok &&
      before.status === state.failed
        ? await this.creator.creatorFor(owner, before.socialAccountId)
        : undefined;
    return db.transaction(async (tx) => {
      const user = await lockUser(tx, owner);
      const [prior] = await readTarget(tx, owner, id, true);
      if (!prior) throw missingTarget();
      const [retry] = await tx
        .select({ id: publishRecords.id })
        .from(publishRecords)
        .where(
          and(
            eq(publishRecords.userId, owner),
            eq(publishRecords.retryOfId, id),
          ),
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
}
