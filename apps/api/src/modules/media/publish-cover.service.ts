import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import {
  auditDelegation,
  lockUser,
  mediaFiles,
  r2UploadHolds,
  resourceOwner,
  storageNodes,
  type Transaction,
} from "@tikhub/db";
import {
  ApiFailure,
  ERROR_CODES,
  mediaFileStatusSchema,
  mediaMetadataStatusSchema,
  type publishCoverInputSchema,
  type publishCoverReservationSchema,
} from "@tikhub/shared";
import {
  invalidUpload,
  uploadCleanupBufferSeconds,
  uploadUrlSeconds,
} from "@tikhub/storage";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { DatabaseService } from "../../common/database.service.js";
import { MediaService } from "./media.service.js";
import { MediaThumbnailService } from "./media-thumbnail.service.js";
import { StorageService } from "./storage.service.js";
import { UploadLeaseService } from "./upload-lease.service.js";

const m = mediaFiles;
const state = mediaFileStatusSchema.enum;
const missing = () =>
  new ApiFailure(ERROR_CODES.NOT_FOUND, "Cover or video not found");

@Injectable()
export class PublishCoverService {
  constructor(
    private readonly database: DatabaseService,
    private readonly media: MediaService,
    private readonly storage: StorageService,
    private readonly leases: UploadLeaseService,
    private readonly thumbnails: MediaThumbnailService,
  ) {}

  private async ownedVideo(tx: Transaction, owner: string, id: string) {
    const [file] = await tx
      .select({ id: m.id })
      .from(m)
      .where(
        and(
          eq(m.id, id),
          eq(m.userId, owner),
          isNull(m.coverForId),
          eq(m.status, state.ready),
        ),
      )
      .for("share");
    if (!file) throw missing();
  }

  reserveCover(
    actor: string,
    input: z.infer<typeof publishCoverInputSchema>,
  ): Promise<z.infer<typeof publishCoverReservationSchema>> {
    const db = this.database.getDb();
    return db.transaction(async (tx) => {
      const owner = await resourceOwner(
        actor,
        mediaFiles,
        input.mediaFileId,
        tx,
      );
      const user = await lockUser(tx, owner);
      await this.ownedVideo(tx, owner, input.mediaFileId);
      const bytes = BigInt(input.sizeBytes);
      await this.media.checkSize(tx, owner, user.tierId, bytes, 0n);
      const node = await this.storage.selectStorageNodeForUpload(bytes, tx);
      const id = randomUUID();
      const name = id + (input.mimeType === "image/jpeg" ? ".jpg" : ".png");
      const objectKey = `u/${encodeURIComponent(owner)}/covers/${name}`;
      const uploadUrl = await this.storage.createPresignedPutUrl(
        node,
        objectKey,
        input.sizeBytes,
        input.mimeType,
      );
      await tx.insert(m).values({
        id,
        coverForId: input.mediaFileId,
        userId: owner,
        storageNodeId: node.id,
        objectKey,
        originalFilename: name,
        sizeBytes: bytes,
        mimeType: input.mimeType,
        expiresAt: new Date(
          Date.now() + (uploadUrlSeconds + uploadCleanupBufferSeconds) * 1000,
        ),
      });
      await tx.insert(r2UploadHolds).values({
        fileId: id,
        nodeId: node.id,
        period: node.periodStart,
        remainingA: 0,
        remainingB: 2,
      });
      await auditDelegation(tx, actor, owner, "upload_cover", "media", id);
      return { coverFileId: id, uploadUrl };
    });
  }

  private coverDimensions(bytes: Uint8Array, mime: string) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const size =
      mime === "image/jpeg"
        ? this.thumbnails.jpegDimensions(bytes, view)
        : mime === "image/png" &&
            bytes.length >= 57 &&
            view.getBigUint64(0) === 0x89504e470d0a1a0an &&
            view.getUint32(8) === 13 &&
            view.getUint32(12) === 0x49484452 &&
            view.getUint32(bytes.length - 8) === 0x49454e44
          ? { width: view.getUint32(16), height: view.getUint32(20) }
          : null;
    if (!size?.width || !size.height || size.width * size.height > 67108864)
      throw invalidUpload();
    return size;
  }

  async completeCover(actor: string, id: string) {
    const owner = await resourceOwner(
      actor,
      mediaFiles,
      id,
      this.database.getDb(),
    );
    const { ready, lease } = await this.leases.beginUpload(owner, id, "cover");
    if (ready) return { coverFileId: id };
    const { file: row, node } = lease;
    try {
      const head = await this.storage.headObject(node, row.objectKey, row.id);
      if (
        head.ContentLength !== Number(row.sizeBytes) ||
        head.ContentType !== row.mimeType
      )
        throw invalidUpload();
      const bytes = await this.storage.readSmallObject(
        node,
        row.objectKey,
        head.ContentLength,
        row.id,
      );
      const dimensions = this.coverDimensions(bytes, row.mimeType);
      return await this.leases.commitUpload(
        owner,
        lease,
        async (tx, tierId) => {
          await auditDelegation(tx, actor, owner, "upload_cover", "media", id);
          if (!row.coverForId) throw missing();
          await this.ownedVideo(tx, owner, row.coverForId);
          await this.media.checkSize(tx, owner, tierId, row.sizeBytes, 0n, id);
          await tx
            .update(storageNodes)
            .set({
              usedBytes: sql`${storageNodes.usedBytes} + ${row.sizeBytes}`,
            })
            .where(eq(storageNodes.id, node.id));
          await tx
            .delete(r2UploadHolds)
            .where(eq(r2UploadHolds.fileId, row.id));
          // Unattached uploads expire. The cleanup worker rechecks draft and task references under the file lock.
          await tx
            .update(m)
            .set({
              ...dimensions,
              status: state.ready,
              metadataStatus: mediaMetadataStatusSchema.enum.ready,
              updatedAt: new Date(),
              deleteAfterAt: row.expiresAt,
            })
            .where(eq(m.id, id));
          return { coverFileId: id };
        },
      );
    } catch (error) {
      await this.leases.releaseUpload(lease);
      throw error;
    }
  }
}
