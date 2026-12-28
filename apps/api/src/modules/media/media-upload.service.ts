import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import {
  auditDelegation,
  chargeR2,
  enqueue,
  isWorkspaceAdmin,
  jobType,
  lockUser,
  mediaFiles,
  r2UploadHolds,
  recordMetricEvents,
  resourceOwner,
  serializeMedia,
  storageNodes,
  type Transaction,
} from "@tikhub/db";
import {
  ApiFailure,
  ERROR_CODES,
  mediaFileStatusSchema,
  mediaMetadataStatusSchema,
  type mediaPresignSchema,
  type mediaPutRetrySchema,
  multipartPartSize,
  multipartThreshold,
  multipartWriteCost,
} from "@tikhub/shared";
import {
  downloadUrlSeconds,
  invalidUpload,
  uploadCleanupBufferSeconds,
  uploadUrlSeconds,
} from "@tikhub/storage";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { DatabaseService } from "../../common/database.service.js";
import { MediaService } from "./media.service.js";
import { MediaThumbnailService } from "./media-thumbnail.service.js";
import { MultipartService } from "./multipart.service.js";
import { StorageService } from "./storage.service.js";
import { UploadLeaseService } from "./upload-lease.service.js";
import { verifyContainer } from "./video-container.js";

const state = mediaFileStatusSchema.enum;
const extensions = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

@Injectable()
export class MediaUploadService {
  constructor(
    private readonly database: DatabaseService,
    private readonly media: MediaService,
    private readonly storage: StorageService,
    private readonly leases: UploadLeaseService,
    private readonly multipart: MultipartService,
    private readonly thumbnails: MediaThumbnailService,
  ) {}

  reserveMedia(actor: string, input: z.infer<typeof mediaPresignSchema>) {
    const db = this.database.getDb();
    return db.transaction(async (tx) => {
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
          await this.media.checkSize(
            tx,
            owner,
            user.tierId,
            sizeBytes,
            0n,
            existing.id,
          );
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
      await this.media.checkSize(tx, owner, user.tierId, sizeBytes, coverBytes);
      const parts = fingerprint
        ? Math.ceil(input.sizeBytes / multipartPartSize(input.sizeBytes))
        : 0;
      const node = await this.storage.selectStorageNodeForUpload(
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
        : await this.storage.createPresignedPutUrl(
            node,
            objectKey,
            input.sizeBytes,
            input.mimeType,
          );
      const thumbnailKey = thumbnail
        ? this.thumbnails.thumbnailObjectKey(objectKey, thumbnail)
        : null;
      const thumbnailUpload =
        thumbnail && thumbnailKey
          ? {
              url: await this.storage.createPresignedPutUrl(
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
          (fingerprint
            ? 86400
            : uploadUrlSeconds + uploadCleanupBufferSeconds) *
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

  private async ownedMedia(tx: Transaction, owner: string, id: string) {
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
  async retryMediaPut(
    actor: string,
    id: string,
    { thumbnail }: z.infer<typeof mediaPutRetrySchema>,
  ) {
    const db = this.database.getDb();
    return db.transaction(async (tx) => {
      const owner = await resourceOwner(actor, mediaFiles, id, tx);
      const user = await lockUser(tx, owner);
      await auditDelegation(tx, actor, owner, "upload_media", "media", id);
      const file = await this.ownedMedia(tx, owner, id);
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
        ? this.thumbnails.thumbnailReservation(key, file.thumbnailSizeBytes)
        : file;
      await this.media.checkSize(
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
        throw new ApiFailure(
          ERROR_CODES.UPLOAD_REJECTED,
          "Upload link expired",
        );
      const url = await this.storage.createPresignedPutUrl(
        node,
        key,
        Number(target.sizeBytes),
        target.mimeType,
        expiresIn,
      );
      return { url };
    });
  }

  async completeMedia(actor: string, id: string) {
    const owner = await resourceOwner(
      actor,
      mediaFiles,
      id,
      this.database.getDb(),
    );
    const { ready, lease } = await this.leases.beginUpload(owner, id, "video");
    if (ready) return serializeMedia(ready);
    const { file: row, node } = lease;
    try {
      if (row.uploadFingerprint) await this.multipart.assembleVideo(node, row);
      const { ContentLength, ContentType } = await this.storage.headObject(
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
        await this.storage.readSmallObject(
          node,
          row.objectKey,
          Math.min(ContentLength, 4096),
          row.id,
          ContentLength,
        ),
        row.mimeType,
      );
      if (row.thumbnailKey) {
        const expected = this.thumbnails.thumbnailReservation(
          row.thumbnailKey,
          row.thumbnailSizeBytes,
        );
        const head = await this.storage.headObject(
          node,
          row.thumbnailKey,
          row.id,
        );
        if (
          head.ContentLength !== expected.sizeBytes ||
          head.ContentType !== expected.mimeType
        )
          throw invalidUpload();
        this.thumbnails.verifyThumbnailBytes(
          await this.storage.readSmallObject(
            node,
            row.thumbnailKey,
            expected.sizeBytes,
            row.id,
          ),
          expected,
        );
      }
      return await this.leases.commitUpload(
        owner,
        lease,
        async (tx, tierId) => {
          await auditDelegation(tx, actor, owner, "upload_media", "media", id);
          await this.media.checkSize(tx, owner, tierId, actual, coverBytes, id);
          const metadata = mediaMetadataStatusSchema.enum;
          const metadataStatus =
            row.durationSeconds || row.width || row.thumbnailKey
              ? metadata.ready
              : metadata.unavailable;
          const accountedBytes = actual + coverBytes;
          await tx
            .update(storageNodes)
            .set({
              usedBytes: sql`${storageNodes.usedBytes} + ${accountedBytes}`,
            })
            .where(eq(storageNodes.id, node.id));
          await tx
            .delete(r2UploadHolds)
            .where(eq(r2UploadHolds.fileId, row.id));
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
        },
      );
    } catch (error) {
      await this.leases.releaseUpload(lease);
      throw error;
    }
  }

  async previewMedia(actor: string, id: string, attachment = false) {
    const owner = await resourceOwner(
      actor,
      mediaFiles,
      id,
      this.database.getDb(),
    );
    const [result] = await this.database
      .getDb()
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
        ? await this.storage.createPresignedGetUrl(
            node,
            file.objectKey,
            file.originalFilename,
          )
        : await this.storage.createPresignedGetUrl(node, file.objectKey),
      expiresIn: downloadUrlSeconds,
    };
  }
}
