import {
  mediaFiles,
  publishBatches,
  publishRecords,
  socialAccounts,
} from "@tikhub/db";
import {
  type ApiError,
  type CreatorInfo,
  ERROR_CODES,
  mediaFileStatusSchema,
  type PublishBatchResults,
  type PublishSubmit,
  platformSchema,
  publishStatusSchema,
} from "@tikhub/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { webDb } from "./database";
import { ApiFailure, itemError } from "./http";
import { webLogger } from "./log";
import { creatorFor } from "./publish-creator";
import {
  confirmEnqueue,
  enqueueTarget,
  readSource,
  readTarget,
  targetValues,
  toTarget,
  touchBatch,
} from "./publish-target-data";
import {
  assertDraftTargets,
  draftInput,
  matchesSubmission,
  missingTarget,
  targetConflict,
} from "./publish-target-validation";
import { lockUser } from "./quota";
import { auditDelegation, isWorkspaceAdmin } from "./resource-owner";

export async function requireOwnedBatch(owner: string, batchId: string) {
  const [batch] = await webDb()
    .select({ id: publishBatches.id })
    .from(publishBatches)
    .where(
      and(eq(publishBatches.id, batchId), eq(publishBatches.userId, owner)),
    );
  if (!batch) throw missingTarget();
}

async function targetResults<T extends { id: string }, Result>(
  batchId: string,
  targets: T[],
  write: (target: T) => Promise<Result>,
) {
  const results: (
    | { id: string; target: Result }
    | { id: string; error: ApiError["error"] }
  )[] = [];
  for (const target of targets) {
    try {
      results.push({ id: target.id, target: await write(target) });
    } catch (error) {
      if (!(error instanceof ApiFailure))
        webLogger.error({}, "Publication target transaction failed");
      results.push({
        id: target.id,
        error: itemError(error),
      });
    }
  }
  return { batchId, results };
}

export async function publish(
  actor: string,
  input: PublishSubmit,
): Promise<PublishBatchResults> {
  let owner = actor;
  const admin = await isWorkspaceAdmin(actor);
  if (admin) {
    const ids = [...new Set(input.targets.map((t) => t.socialAccountId))];
    const files = [...new Set(input.targets.map((t) => t.mediaFileId))];
    const db = webDb();
    const [selected, assets] = await Promise.all([
      db
        .select({ userId: socialAccounts.userId })
        .from(socialAccounts)
        .where(inArray(socialAccounts.id, ids)),
      db
        .select({ userId: mediaFiles.userId })
        .from(mediaFiles)
        .where(
          and(inArray(mediaFiles.id, files), isNull(mediaFiles.coverForId)),
        ),
    ]);
    if (
      !selected.length ||
      selected.length !== ids.length ||
      files.length !== assets.length
    )
      throw missingTarget();
    owner = selected[0].userId;
    if ([...selected, ...assets].some((r) => r.userId !== owner))
      throw new ApiFailure(
        ERROR_CODES.VALIDATION_ERROR,
        "同一批发布的账号和素材必须属于同一用户",
        { reason: "owner_mismatch" },
      );
  }
  // Creator lookup can refresh credentials. Never hold the user lock during network I/O.
  const accounts = await webDb()
    .select({ id: socialAccounts.id })
    .from(socialAccounts)
    .where(
      and(
        eq(socialAccounts.userId, owner),
        eq(socialAccounts.platform, platformSchema.enum.tiktok),
        inArray(
          socialAccounts.id,
          input.targets.map((t) => t.socialAccountId),
        ),
      ),
    );
  const creators = new Map<string, CreatorInfo | ApiFailure>();
  if (accounts.length > 1)
    assertDraftTargets(
      input.targets,
      accounts.map((a) => ({ ...a, platform: platformSchema.enum.tiktok })),
      [],
    );
  for (const { id } of accounts) {
    try {
      creators.set(id, await creatorFor(owner, id));
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      creators.set(id, error);
    }
  }
  const { batchId, targets } = input;
  return webDb().transaction(async (batchTx) => {
    // Serialize appends before checking the whole batch. Per-target savepoints retain partial results.
    const user = await lockUser(batchTx, owner);
    const accounts = await batchTx
      .select({ id: socialAccounts.id, platform: socialAccounts.platform })
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.userId, owner),
          inArray(
            socialAccounts.id,
            targets.map((t) => t.socialAccountId),
          ),
        ),
      );
    const existing = await batchTx
      .select({
        id: publishRecords.id,
        mediaFileId: publishRecords.mediaFileId,
        platform: publishRecords.platform,
      })
      .from(publishRecords)
      .where(
        and(
          eq(publishRecords.userId, owner),
          eq(publishRecords.batchId, batchId),
          isNull(publishRecords.retryOfId),
        ),
      );
    assertDraftTargets(targets, accounts, existing);
    return targetResults(batchId, targets, (input) =>
      batchTx.transaction(async (tx) => {
        const [existing] = await readTarget(tx, owner, input.id);
        if (existing) {
          if (existing.batchId !== batchId) throw missingTarget();
          const current = toTarget(existing);
          if (!matchesSubmission(current, input))
            throw targetConflict(existing);
          return current;
        }

        const source = await readSource(
          tx,
          owner,
          input.mediaFileId,
          input.socialAccountId,
          true,
        );
        if (
          source.mediaStatus !== mediaFileStatusSchema.enum.ready &&
          source.mediaStatus !== mediaFileStatusSchema.enum.pending_upload
        )
          throw new ApiFailure(
            ERROR_CODES.INVALID_STATE_TRANSITION,
            "Media is unavailable",
          );
        const edit = draftInput(source.platform, input);
        const info = creators.get(input.socialAccountId);
        if (info instanceof ApiFailure) throw info;
        const queued = await confirmEnqueue(
          tx,
          owner,
          user.tierId,
          {
            ...input,
            batchId,
            platform: source.platform,
            version: 1,
            quotaUtcDate: null,
            retryOfId: null,
            status: publishStatusSchema.enum.queued,
            updatedAt: new Date().toISOString(),
            scheduledAt: edit.scheduledAt?.toISOString() ?? null,
          },
          source,
          info,
        );
        const values = targetValues(edit);
        await tx
          .insert(publishBatches)
          .values({ id: batchId, userId: owner })
          .onConflictDoNothing();
        const [batch] = await tx
          .select({ id: publishBatches.id })
          .from(publishBatches)
          .where(
            and(
              eq(publishBatches.id, batchId),
              eq(publishBatches.userId, owner),
            ),
          );
        if (!batch) throw missingTarget();
        const [row] = await tx
          .insert(publishRecords)
          .values({
            ...values,
            id: input.id,
            batchId,
            userId: owner,
            mediaFileId: input.mediaFileId,
            socialAccountId: input.socialAccountId,
            ...queued,
            platform: source.platform,
          })
          .onConflictDoNothing()
          .returning();
        if (!row) {
          const [duplicate] = await tx
            .select()
            .from(publishRecords)
            .where(
              and(
                eq(publishRecords.batchId, batchId),
                eq(publishRecords.userId, owner),
                eq(publishRecords.mediaFileId, input.mediaFileId),
                eq(publishRecords.socialAccountId, input.socialAccountId),
                isNull(publishRecords.retryOfId),
              ),
            );
          if (duplicate) throw targetConflict(duplicate);
          throw missingTarget();
        }
        await auditDelegation(
          tx,
          actor,
          owner,
          "create_publication",
          "publication",
          row.id,
        );
        await enqueueTarget(tx, row, queued.scheduledAt);
        await touchBatch(tx, owner, batchId, row.updatedAt);
        return toTarget(row);
      }),
    );
  });
}
