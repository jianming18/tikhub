import { Injectable } from "@nestjs/common";
import {
  assertCollection,
  auditDelegation,
  isWorkspaceAdmin,
  lockUser,
  mediaFiles,
  mediaFileTags,
  mediaTags,
  missingResource,
  publishRecords,
  resourceOwner,
  serializeMedia,
  storageNodes,
} from "@tikhub/db";
import {
  type ApiError,
  ApiFailure,
  type bulkDeleteSchema,
  type bulkMoveSchema,
  type bulkTagsSchema,
  ERROR_CODES,
  mediaFileStatusSchema,
  type mediaOrganizationPatchSchema,
  organizedMediaSchema,
  publishStatusSchema,
} from "@tikhub/shared";
import { itemError } from "@tikhub/shared/server";
import { downloadUrlSeconds } from "@tikhub/storage";
import { and, count, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import type { z } from "zod";
import { DatabaseService } from "../../common/database.service.js";
import { LoggerService } from "../../common/logger.service.js";
import { MediaService } from "./media.service.js";
import { StorageService } from "./storage.service.js";

const state = mediaFileStatusSchema.enum;
type Patch = z.infer<typeof mediaOrganizationPatchSchema>;
type TagChange = { addTagIds: string[]; removeTagIds: string[] };

@Injectable()
export class MediaOrganizationService {
  constructor(
    private readonly database: DatabaseService,
    private readonly media: MediaService,
    private readonly storage: StorageService,
    private readonly logger: LoggerService,
  ) {}

  async mediaExtras(
    owner: string | null,
    rows: (typeof mediaFiles.$inferSelect)[],
  ) {
    if (!rows.length) return [];
    const db = this.database.getDb();
    const ids = rows.map(({ id }) => id);
    const [tags, counts] = await Promise.all([
      db
        .select({ id: mediaFileTags.mediaFileId, tagId: mediaFileTags.tagId })
        .from(mediaFileTags)
        .where(
          and(
            owner === null ? undefined : eq(mediaFileTags.userId, owner),
            inArray(mediaFileTags.mediaFileId, ids),
          ),
        )
        .orderBy(mediaFileTags.tagId),
      db
        .select({
          id: publishRecords.mediaFileId,
          platform: publishRecords.platform,
          total: count(),
        })
        .from(publishRecords)
        .where(
          and(
            owner === null ? undefined : eq(publishRecords.userId, owner),
            inArray(publishRecords.mediaFileId, ids),
            eq(publishRecords.status, publishStatusSchema.enum.published),
          ),
        )
        .groupBy(publishRecords.mediaFileId, publishRecords.platform)
        .orderBy(publishRecords.platform),
    ]);
    const tagIds = Map.groupBy(tags, (tag) => tag.id);
    const published = Map.groupBy(counts, (row) => row.id);
    return rows.map((row) =>
      organizedMediaSchema.parse({
        ...row,
        ...serializeMedia(row),
        tagIds: tagIds.get(row.id)?.map(({ tagId }) => tagId) ?? [],
        hasThumbnail: row.thumbnailKey !== null && !row.thumbnailPending,
        publishedCount:
          published.get(row.id)?.reduce((n, item) => n + item.total, 0) ?? 0,
        publishedPlatforms:
          published.get(row.id)?.map((item) => item.platform) ?? [],
      }),
    );
  }

  private async assertTags(
    db: Pick<ReturnType<DatabaseService["getDb"]>, "select">,
    owner: string,
    tagIds: string[],
  ) {
    if (!tagIds.length) return;
    const tags = await db
      .select({ id: mediaTags.id })
      .from(mediaTags)
      .where(and(eq(mediaTags.userId, owner), inArray(mediaTags.id, tagIds)));
    if (tags.length !== new Set(tagIds).size) throw missingResource();
  }

  organizeMedia(
    actor: string,
    id: string,
    patch: Patch,
    tagChange?: TagChange,
  ) {
    const db = this.database.getDb();
    return db.transaction(async (tx) => {
      const owner = await resourceOwner(actor, mediaFiles, id, tx);
      await lockUser(tx, owner);
      await auditDelegation(tx, actor, owner, "organize_media", "media", id);
      const filter = and(
        eq(mediaFiles.userId, owner),
        isNull(mediaFiles.coverForId),
        eq(mediaFiles.id, id),
        ne(mediaFiles.status, state.deleted),
      );
      const [file] = await tx
        .select()
        .from(mediaFiles)
        .where(filter)
        .for("update");
      if (!file) throw missingResource();
      if (file.status === state.deleting)
        throw new ApiFailure(
          ERROR_CODES.INVALID_STATE_TRANSITION,
          "Media is being deleted",
        );
      if (patch.folderId)
        await assertCollection(tx, "folders", owner, patch.folderId);
      await this.assertTags(
        tx,
        owner,
        patch.tagIds ?? [
          ...(tagChange?.addTagIds ?? []),
          ...(tagChange?.removeTagIds ?? []),
        ],
      );
      const association = and(
        eq(mediaFileTags.userId, owner),
        eq(mediaFileTags.mediaFileId, id),
      );
      if (patch.tagIds) await tx.delete(mediaFileTags).where(association);
      if (tagChange?.removeTagIds.length) {
        await tx
          .delete(mediaFileTags)
          .where(
            and(
              association,
              inArray(mediaFileTags.tagId, tagChange.removeTagIds),
            ),
          );
      }
      const add = patch.tagIds ?? tagChange?.addTagIds ?? [];
      if (add.length)
        await tx
          .insert(mediaFileTags)
          .values(
            add.map((tagId) => ({ userId: owner, mediaFileId: id, tagId })),
          )
          .onConflictDoNothing();
      const [updated] = await tx
        .update(mediaFiles)
        .set({
          folderId: patch.folderId,
          updatedAt: new Date(),
        })
        .where(filter)
        .returning({
          folderId: mediaFiles.folderId,
        });
      const tags = await tx
        .select({ tagId: mediaFileTags.tagId })
        .from(mediaFileTags)
        .where(association)
        .orderBy(mediaFileTags.tagId);
      return { id, ...updated, tagIds: tags.map(({ tagId }) => tagId) };
    });
  }

  private async bulkMedia<Result extends object>(
    ids: string[],
    run: (id: string) => Promise<Result>,
  ) {
    const results: (
      | {
          id: string;
          error: ApiError["error"];
        }
      | ({ id: string } & Result)
    )[] = [];
    for (const id of ids) {
      try {
        results.push({ id, ...(await run(id)) });
      } catch (error) {
        if (!(error instanceof ApiFailure))
          this.logger.error(
            { err: error },
            "Media bulk item transaction failed",
          );
        results.push({
          id,
          error: itemError(error),
        });
      }
    }
    return { results };
  }

  async moveMedia(owner: string, input: z.infer<typeof bulkMoveSchema>) {
    const db = this.database.getDb();
    if (input.folderId && !(await isWorkspaceAdmin(owner, db)))
      await assertCollection(db, "folders", owner, input.folderId);
    return this.bulkMedia(input.mediaFileIds, async (id) => {
      const { folderId } = await this.organizeMedia(owner, id, {
        folderId: input.folderId,
      });
      return { folderId };
    });
  }

  async tagMedia(owner: string, input: z.infer<typeof bulkTagsSchema>) {
    const db = this.database.getDb();
    if (!(await isWorkspaceAdmin(owner, db)))
      await this.assertTags(db, owner, [
        ...input.addTagIds,
        ...input.removeTagIds,
      ]);
    return this.bulkMedia(input.mediaFileIds, async (id) => {
      const { tagIds } = await this.organizeMedia(owner, id, {}, input);
      return { tagIds };
    });
  }

  deleteMediaBatch(owner: string, input: z.infer<typeof bulkDeleteSchema>) {
    return this.bulkMedia(input.mediaFileIds, async (id) => ({
      cleanupStatus: (await this.media.deleteMedia(owner, id, {
        allowAlreadyDeleted: true,
      }))
        ? state.deleted
        : state.deleting,
    }));
  }

  async thumbnailMedia(owner: string, ids: string[]) {
    const db = this.database.getDb();
    const rows = await db
      .select({
        id: mediaFiles.id,
        key: mediaFiles.thumbnailKey,
        node: storageNodes,
      })
      .from(mediaFiles)
      .innerJoin(storageNodes, eq(mediaFiles.storageNodeId, storageNodes.id))
      .where(
        and(
          (await isWorkspaceAdmin(owner, db))
            ? isNotNull(mediaFiles.userId)
            : eq(mediaFiles.userId, owner),
          isNull(mediaFiles.coverForId),
          inArray(mediaFiles.id, ids),
          eq(mediaFiles.status, state.ready),
          isNotNull(mediaFiles.thumbnailKey),
          eq(mediaFiles.thumbnailPending, false),
        ),
      );
    const items: { id: string; url: string }[] = [];
    for (const group of Map.groupBy(rows, (row) => row.node.id).values()) {
      const node = group[0].node;
      const files = group.flatMap(({ id, key }) => (key ? [{ id, key }] : []));
      try {
        const urls = await this.storage.createPresignedGetUrls(
          node,
          files.map((file) => file.key),
        );
        for (const [index, { id }] of files.entries())
          items.push({ id, url: urls[index] });
      } catch (err) {
        this.logger.error({ err, nodeId: node.id }, "Thumbnail signing failed");
        throw err;
      }
    }
    return { items, expiresIn: downloadUrlSeconds };
  }
}
