import { randomUUID } from "node:crypto";
import {
  chargeR2,
  enqueue,
  jobType,
  mediaFiles,
  noOpenPublications,
  queueMediaCleanup,
  r2UploadHolds,
  recordMetricEvents,
  storageNodes,
} from "@tikhub/db";
import {
  ERROR_CODES,
  mediaFileStatusSchema,
  mediaMetadataStatusSchema,
  type mediaPresignSchema,
  type mediaPutRetrySchema,
  multipartPartSize,
  multipartThreshold,
  multipartWriteCost,
} from "@tikhub/shared";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { webDb } from "./database";
import { ApiFailure } from "./http";
import {
  invalidUpload,
  thumbnailObjectKey,
  thumbnailReservation,
  verifyThumbnailBytes,
} from "./media-thumbnail";
import { assembleVideo } from "./multipart";
import { lockUser, storageUsage, type Transaction, userTier } from "./quota";
import {
  auditDelegation,
  isWorkspaceAdmin,
  resourceOwner,
} from "./resource-owner";
import { serializeMedia } from "./serialization";
import {
  createPresignedGetUrl,
  createPresignedPutUrl,
  downloadUrlSeconds,
  headObject,
  readSmallObject,
  selectStorageNodeForUpload,
  uploadCleanupBufferSeconds,
  uploadUrlSeconds,
} from "./storage";
import { beginUpload, commitUpload, releaseUpload } from "./upload-lease";
import { verifyContainer } from "./video-container";

const state = mediaFileStatusSchema.enum;
const extensions = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

export async function checkSize(
  tx: Transaction,
  owner: string,
  tierId: string | null,
  bytes: bigint,
  thumbnailBytes: bigint,
  exclude?: string,
) {
  if (tierId === null) return;
  const tier = await userTier(tx, tierId);
  if (bytes > tier.maxFileSizeBytes)
    throw new ApiFailure(
      ERROR_CODES.FILE_SIZE_LIMIT_EXCEEDED,
      "Video exceeds the single-file limit",
    );
  const { total } = await storageUsage(tx, owner, exclude);
  if (bytes + thumbnailBytes + total > tier.maxStorageBytes)
    throw new ApiFailure(
      ERROR_CODES.STORAGE_QUOTA_EXCEEDED,
      "Video exceeds the storage limit",
    );
}

export function reserveMedia(
  actor: string,
  input: z.infer<typeof mediaPresignSchema>,
) {
  return webDb().transaction(async (tx) => {
    const { ownerId, thumbnail, ...video } = input;
    if (ownerId && !(await isWorkspaceAdmin(actor, tx)))
      throw new ApiFailure(
        ERROR_CODES.FORBIDDEN,
        "Administrator access required",
      );
    const owner = ownerId ?? actor;
    const user = await lockUser(tx, owner);
    const sizeBytes = BigInt(video.sizeBytes);
    const thumbnailSizeBytes = thumbnail ? BigInt(thumbnail.sizeBytes) : null;
    const coverBytes = thumbnailSizeBytes ?? 0n;
    const fingerprint = input.uploadFingerprint;
    if (fingerprint) {
      if (
        thumbnail ||
        input.sizeBytes < multipartThreshold ||
        input.sizeBytes > 5 * 1024 ** 4
      )
        throw invalidUpload();
      const [existing] = await tx
        .select()
        .from(mediaFiles)
        .where(
          and(
            eq(mediaFiles.userId, owner),
            eq(mediaFiles.uploadFingerprint, fingerprint),
            eq(mediaFiles.sizeBytes, sizeBytes),
            eq(mediaFiles.mimeType, input.mimeType),
            eq(mediaFiles.status, state.pending_upload),
            gt(mediaFiles.expiresAt, new Date()),
            isNull(mediaFiles.coverForId),
          ),
        )
        .limit(1);
      if (existing) {
        await checkSize(tx, owner, user.tierId, sizeBytes, 0n, existing.id);
        await auditDelegation(
          tx,
          actor,
          owner,
          "upload_media",
          "media",
          existing.id,
        );
        return {
          mediaFileId: existing.id,
          partSize: multipartPartSize(input.sizeBytes),
        };
      }
    }
    await checkSize(tx, owner, user.tierId, sizeBytes, coverBytes);
    const parts = fingerprint
      ? Math.ceil(input.sizeBytes / multipartPartSize(input.sizeBytes))
      : 0;
    const node = await selectStorageNodeForUpload(
      sizeBytes + coverBytes,
      tx,
      thumbnail ? 2 : 1,
      parts,
    );
    const id = randomUUID();
    await auditDelegation(tx, actor, owner, "upload_media", "media", id);
    const now = new Date();
    const objectKey = `u/${encodeURIComponent(owner)}/${now.toISOString().slice(0, 7).replace("-", "/")}/${id}.${extensions[input.mimeType]}`;
    const uploadUrl = fingerprint
      ? undefined
      : await createPresignedPutUrl(
          node,
          objectKey,
          input.sizeBytes,
          input.mimeType,
        );
    const thumbnailKey = thumbnail
      ? thumbnailObjectKey(objectKey, thumbnail)
      : null;
    const thumbnailUpload =
      thumbnail && thumbnailKey
        ? {
            url: await createPresignedPutUrl(
              node,
              thumbnailKey,
              thumbnail.sizeBytes,
              thumbnail.mimeType,
            ),
            headers: {
              "Content-Type": thumbnail.mimeType,
              "If-None-Match": "*",
            },
            expiresIn: uploadUrlSeconds,
          }
        : undefined;
    // Single PUTs need a cleanup buffer. Only the server can finalize multipart objects.
    const expiresAt = new Date(
      Date.now() +
        (fingerprint ? 86400 : uploadUrlSeconds + uploadCleanupBufferSeconds) *
          1000,
    );
    await tx.insert(mediaFiles).values({
      ...video,
      thumbnailKey,
      thumbnailSizeBytes,
      id,
      userId: owner,
      storageNodeId: node.id,
      objectKey,
      sizeBytes,
      expiresAt,
    });
    await tx.insert(r2UploadHolds).values({
      fileId: id,
      nodeId: node.id,
      period: node.periodStart,
      remainingA: multipartWriteCost(parts),
      remainingB: thumbnail ? 4 : 2,
    });
    return {
      mediaFileId: id,
      uploadUrl,
      thumbnailUpload,
      partSize: fingerprint ? multipartPartSize(input.sizeBytes) : undefined,
    };
  });
}

async function ownedMedia(tx: Transaction, owner: string, id: string) {
  const [row] = await tx
    .select()
    .from(mediaFiles)
    .where(
      and(
        eq(mediaFiles.userId, owner),
        isNull(mediaFiles.coverForId),
        eq(mediaFiles.id, id),
      ),
    )
    .for("update");
  if (!row)
    throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Video file was not found");
  return row;
}

// Retrying a direct PUT never allocates a different key or extends the original cleanup deadline.
export async function retryMediaPut(
  actor: string,
  id: string,
  { thumbnail }: z.infer<typeof mediaPutRetrySchema>,
) {
  return webDb().transaction(async (tx) => {
    const owner = await resourceOwner(actor, mediaFiles, id, tx);
    const user = await lockUser(tx, owner);
    await auditDelegation(tx, actor, owner, "upload_media", "media", id);
    const file = await ownedMedia(tx, owner, id);
    if (
      file.status !== state.pending_upload ||
      !file.expiresAt ||
      file.uploadFingerprint ||
      (file.uploadLease &&
        file.uploadLeaseUntil &&
        file.uploadLeaseUntil > new Date())
    )
      throw new ApiFailure(
        ERROR_CODES.INVALID_STATE_TRANSITION,
        "Inactive direct upload",
      );
    const key = thumbnail ? file.thumbnailKey : file.objectKey;
    if (!key) throw invalidUpload();
    const target = thumbnail
      ? thumbnailReservation(key, file.thumbnailSizeBytes)
      : file;
    await checkSize(
      tx,
      owner,
      user.tierId,
      file.sizeBytes,
      file.thumbnailSizeBytes ?? 0n,
      file.id,
    );
    const [node] = await tx
      .select()
      .from(storageNodes)
      .where(eq(storageNodes.id, file.storageNodeId ?? ""));
    if (!node || !(await chargeR2(tx, node, 1, 0, "link", file.id)))
      throw new ApiFailure(
        ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
        "Retry budget unavailable",
      );
    const expiresIn = Math.min(
      uploadUrlSeconds,
      Math.floor((file.expiresAt.getTime() - Date.now()) / 1000) -
        uploadCleanupBufferSeconds,
    );
    if (expiresIn <= 0)
      throw new ApiFailure(ERROR_CODES.UPLOAD_REJECTED, "Upload link expired");
    const url = await createPresignedPutUrl(
      node,
      key,
      Number(target.sizeBytes),
      target.mimeType,
      expiresIn,
    );
    return { url };
  });
}

export async function completeMedia(actor: string, id: string) {
  const owner = await resourceOwner(actor, mediaFiles, id);
  const { ready, lease } = await beginUpload(owner, id, "video");
  if (ready) return serializeMedia(ready);
  const { file: row, node } = lease;
  try {
    if (row.uploadFingerprint) await assembleVideo(node, row);
    const { ContentLength, ContentType } = await headObject(
      node,
      row.objectKey,
      row.id,
    );
    if (
      !ContentLength ||
      !Number.isSafeInteger(ContentLength) ||
      ContentLength < 1
    ) {
      throw new ApiFailure(
        ERROR_CODES.VALIDATION_ERROR,
        "Uploaded video has an invalid size",
      );
    }
    const actual = BigInt(ContentLength);
    const coverBytes = row.thumbnailSizeBytes ?? 0n;

    if (row.sizeBytes !== actual || row.mimeType !== ContentType) {
      throw invalidUpload();
    }
    verifyContainer(
      await readSmallObject(
        node,
        row.objectKey,
        Math.min(ContentLength, 4096),
        row.id,
        ContentLength,
      ),
      row.mimeType,
    );
    if (row.thumbnailKey) {
      const expected = thumbnailReservation(
        row.thumbnailKey,
        row.thumbnailSizeBytes,
      );
      const head = await headObject(node, row.thumbnailKey, row.id);
      if (
        head.ContentLength !== expected.sizeBytes ||
        head.ContentType !== expected.mimeType
      )
        throw invalidUpload();
      verifyThumbnailBytes(
        await readSmallObject(
          node,
          row.thumbnailKey,
          expected.sizeBytes,
          row.id,
        ),
        expected,
      );
    }
    return await commitUpload(owner, lease, async (tx, tierId) => {
      await auditDelegation(tx, actor, owner, "upload_media", "media", id);
      await checkSize(tx, owner, tierId, actual, coverBytes, id);
      const metadata = mediaMetadataStatusSchema.enum;
      const metadataStatus =
        row.durationSeconds || row.width || row.thumbnailKey
          ? metadata.ready
          : metadata.unavailable;
      const accountedBytes = actual + coverBytes;
      await tx
        .update(storageNodes)
        .set({ usedBytes: sql`${storageNodes.usedBytes} + ${accountedBytes}` })
        .where(eq(storageNodes.id, node.id));
      await tx.delete(r2UploadHolds).where(eq(r2UploadHolds.fileId, row.id));
      const [ready] = await tx
        .update(mediaFiles)
        .set({
          status: state.ready,
          metadataStatus,
          updatedAt: new Date(),
          ...(row.uploadFingerprint && {
            multipartId: null,
            multipartStarted: false,
            uploadFingerprint: null,
            expiresAt: null,
          }),
        })
        .where(eq(mediaFiles.id, id))
        .returning();
      await recordMetricEvents(tx, [
        {
          metric: "video_upload",
          eventKey: ready.id,
          dimensionKey: node.id,
          occurredAt: ready.updatedAt,
          value: actual,
        },
      ]);
      await enqueue(tx, {
        type: jobType.inspect_media,
        dedupeKey: `inspect:${id}`,
        payload: { userId: owner, mediaFileId: id },
      });
      return serializeMedia(ready);
    });
  } catch (error) {
    await releaseUpload(lease);
    throw error;
  }
}

export async function previewMedia(
  actor: string,
  id: string,
  attachment = false,
) {
  const owner = await resourceOwner(actor, mediaFiles, id);
  const [result] = await webDb()
    .select({ file: mediaFiles, node: storageNodes })
    .from(mediaFiles)
    .leftJoin(storageNodes, eq(storageNodes.id, mediaFiles.storageNodeId))
    .where(
      and(
        eq(mediaFiles.userId, owner),
        isNull(mediaFiles.coverForId),
        eq(mediaFiles.id, id),
      ),
    );
  if (!result)
    throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Video file was not found");
  const { file, node } = result;
  if (file.status !== state.ready)
    throw new ApiFailure(
      ERROR_CODES.INVALID_STATE_TRANSITION,
      "Video is not ready for preview",
    );
  if (!node)
    throw new ApiFailure(
      ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
      "Video storage node is unavailable",
    );
  return {
    url: attachment
      ? await createPresignedGetUrl(node, file.objectKey, file.originalFilename)
      : await createPresignedGetUrl(node, file.objectKey),
    expiresIn: downloadUrlSeconds,
  };
}

export async function deleteMedia(
  actor: string,
  id: string,
  {
    pendingOnly = false,
    allowAlreadyDeleted = false,
  }: {
    pendingOnly?: boolean;
    allowAlreadyDeleted?: boolean;
  } = {},
) {
  const db = webDb();
  return db.transaction(async (tx) => {
    const owner = await resourceOwner(actor, mediaFiles, id, tx);
    await lockUser(tx, owner);
    const row = await ownedMedia(tx, owner, id);
    if (row.status === state.deleted) {
      if (allowAlreadyDeleted) return true;
      throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Video file was not found");
    }
    if (pendingOnly && row.status !== state.pending_upload)
      throw new ApiFailure(
        ERROR_CODES.INVALID_STATE_TRANSITION,
        "Upload is no longer pending",
      );
    if (row.status !== state.deleting) {
      const [reference] = await tx
        .select({ id: mediaFiles.id })
        .from(mediaFiles)
        .where(
          and(eq(mediaFiles.id, id), sql`not (${noOpenPublications(tx)})`),
        );
      if (reference)
        throw new ApiFailure(
          ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
          "Cancel the publication or wait for it to finish before deleting this video",
        );
      await queueMediaCleanup(tx, row);
      await auditDelegation(tx, actor, owner, "delete_media", "media", id);
    }
    return false;
  });
}
