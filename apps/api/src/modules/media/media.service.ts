import { Injectable } from "@nestjs/common";
import {
  auditDelegation,
  lockUser,
  mediaFiles,
  noOpenPublications,
  queueMediaCleanup,
  resourceOwner,
  storageUsage,
  type Transaction,
  userTier,
} from "@tikhub/db";
import { ApiFailure, ERROR_CODES, mediaFileStatusSchema } from "@tikhub/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";

const state = mediaFileStatusSchema.enum;

@Injectable()
export class MediaService {
  constructor(private readonly database: DatabaseService) {}

  async checkSize(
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

  async deleteMedia(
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
    const db = this.database.getDb();
    return db.transaction(async (tx) => {
      const owner = await resourceOwner(actor, mediaFiles, id, tx);
      await lockUser(tx, owner);
      const row = await this.ownedMedia(tx, owner, id);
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
}
