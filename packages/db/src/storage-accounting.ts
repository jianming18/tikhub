import { mediaFileStatusSchema } from "@tikhub/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Transaction } from "./queue.js";
import {
  mediaFiles,
  mediaFileTags,
  r2UploadHolds,
  storageNodes,
  tourAssets,
} from "./schema/index.js";

export const mediaStorageBytes = sql`${mediaFiles.sizeBytes} + coalesce(${mediaFiles.thumbnailSizeBytes}, 0)`;

const state = mediaFileStatusSchema.enum;

export async function finishMediaCleanup(tx: Transaction, id: string) {
  const [file] = await tx
    .select()
    .from(mediaFiles)
    .where(and(eq(mediaFiles.id, id), eq(mediaFiles.status, state.deleting)))
    .for("update");
  if (!file) return false;
  await tx
    .update(mediaFiles)
    .set({
      status: state.deleted,
      multipartId: null,
      multipartStarted: false,
      uploadLease: null,
      uploadLeaseUntil: null,
      uploadFingerprint: null,
      folderId: null,
      thumbnailKey: null,
      thumbnailPending: false,
      thumbnailSizeBytes: null,
      updatedAt: new Date(),
    })
    .where(eq(mediaFiles.id, id));
  await tx.delete(mediaFileTags).where(eq(mediaFileTags.mediaFileId, id));
  if (file.storageNodeId && file.cleanupAccountingGeneration !== null) {
    await tx
      .update(storageNodes)
      .set({
        usedBytes: sql`greatest(0, ${storageNodes.usedBytes} - ${file.sizeBytes + (file.thumbnailSizeBytes ?? 0n)})`,
      })
      .where(
        and(
          eq(storageNodes.id, file.storageNodeId),
          eq(
            storageNodes.accountingGeneration,
            file.cleanupAccountingGeneration,
          ),
        ),
      );
  }
  await tx.delete(r2UploadHolds).where(eq(r2UploadHolds.fileId, id));
  return true;
}

export async function recalibrateStorageUsage(tx: Transaction) {
  // Lock nodes in a stable order before taking the aggregate snapshot.
  const nodes = await tx
    .select({ id: storageNodes.id })
    .from(storageNodes)
    .orderBy(storageNodes.id)
    .for("no key update");
  if (nodes.length === 0) return;
  const totals = tx
    .select({
      id: storageNodes.id,
      bytes: sql`coalesce(sum(${mediaStorageBytes}), 0)`.as("bytes"),
    })
    .from(storageNodes)
    .leftJoin(
      mediaFiles,
      and(
        eq(mediaFiles.storageNodeId, storageNodes.id),
        eq(mediaFiles.status, state.ready),
      ),
    )
    .where(
      inArray(
        storageNodes.id,
        nodes.map(({ id }) => id),
      ),
    )
    .groupBy(storageNodes.id)
    .as("totals");
  await tx
    .update(storageNodes)
    .set({
      usedBytes: sql`${totals.bytes} + (select coalesce(sum(${tourAssets.sizeBytes}),0) from ${tourAssets} where ${tourAssets.storageNodeId} = ${storageNodes.id})`,
      accountingGeneration: sql`${storageNodes.accountingGeneration} + 1`,
    })
    .from(totals)
    .where(eq(storageNodes.id, totals.id));
}

// Call after locking the node. Pending uploads and unaccounted cleanup still consume capacity.
export function reservedNodeBytes(tx: Transaction) {
  return tx
    .select({ total: sql`coalesce(sum(${mediaStorageBytes}), 0)` })
    .from(mediaFiles)
    .where(
      and(
        eq(mediaFiles.storageNodeId, storageNodes.id),
        sql`(${mediaFiles.status} = ${state.pending_upload} or (
        ${inArray(mediaFiles.status, [state.deleting, state.delete_failed])}
        and ${mediaFiles.cleanupAccountingGeneration} is distinct from ${storageNodes.accountingGeneration}
      ))`,
      ),
    );
}
