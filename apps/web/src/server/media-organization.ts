import {
  mediaFiles,
  mediaFileTags,
  mediaTags,
  publishRecords,
  storageNodes,
} from "@tikhub/db";
import {
  type ApiError,
  type bulkDeleteSchema,
  type bulkMoveSchema,
  type bulkTagsSchema,
  ERROR_CODES,
  mediaFileStatusSchema,
  type mediaOrganizationPatchSchema,
  organizedMediaSchema,
  publishStatusSchema,
} from "@tikhub/shared";
import { and, count, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import type { z } from "zod";
import { webDb } from "./database";
import { assertCollection, missingResource } from "./governance-collections";
import { ApiFailure, itemError } from "./http";
import { webLogger } from "./log";
import { deleteMedia } from "./media";
import { lockUser } from "./quota";
import {
  auditDelegation,
  isWorkspaceAdmin,
  resourceOwner,
} from "./resource-owner";
import { serializeMedia } from "./serialization";
import { createPresignedGetUrls, downloadUrlSeconds } from "./storage";

const state = mediaFileStatusSchema.enum;
type Patch = z.infer<typeof mediaOrganizationPatchSchema>;
type TagChange = { addTagIds: string[]; removeTagIds: string[] };

export async function mediaExtras(
  owner: string | null,
  rows: (typeof mediaFiles.$inferSelect)[],
) {
  if (!rows.length) return [];
  const db = webDb();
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

export async function assertMediaOwner(owner: string, id: string) {
  const [file] = await webDb()
    .select({ id: mediaFiles.id })
    .from(mediaFiles)
    .where(
      and(
        eq(mediaFiles.userId, owner),
        isNull(mediaFiles.coverForId),
        eq(mediaFiles.id, id),
      ),
    );
  if (!file) throw missingResource();
}

async function assertTags(
  db: Pick<ReturnType<typeof webDb>, "select">,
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

export function organizeMedia(
  actor: string,
  id: string,
  patch: Patch,
  tagChange?: TagChange,
) {
  return webDb().transaction(async (tx) => {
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
    await assertTags(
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
        .values(add.map((tagId) => ({ userId: owner, mediaFileId: id, tagId })))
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

async function bulkMedia<Result extends object>(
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
        webLogger.error({}, "Media bulk item transaction failed");
      results.push({
        id,
        error: itemError(error),
      });
    }
  }
  return { results };
}

export async function moveMedia(
  owner: string,
  input: z.infer<typeof bulkMoveSchema>,
) {
  if (input.folderId && !(await isWorkspaceAdmin(owner)))
    await assertCollection(webDb(), "folders", owner, input.folderId);
  return bulkMedia(input.mediaFileIds, async (id) => {
    const { folderId } = await organizeMedia(owner, id, {
      folderId: input.folderId,
    });
    return { folderId };
  });
}

export async function tagMedia(
  owner: string,
  input: z.infer<typeof bulkTagsSchema>,
) {
  if (!(await isWorkspaceAdmin(owner)))
    await assertTags(webDb(), owner, [
      ...input.addTagIds,
      ...input.removeTagIds,
    ]);
  return bulkMedia(input.mediaFileIds, async (id) => {
    const { tagIds } = await organizeMedia(owner, id, {}, input);
    return { tagIds };
  });
}

export function deleteMediaBatch(
  owner: string,
  input: z.infer<typeof bulkDeleteSchema>,
) {
  return bulkMedia(input.mediaFileIds, async (id) => ({
    cleanupStatus: (await deleteMedia(owner, id, { allowAlreadyDeleted: true }))
      ? state.deleted
      : state.deleting,
  }));
}

export async function thumbnailMedia(owner: string, ids: string[]) {
  const rows = await webDb()
    .select({
      id: mediaFiles.id,
      key: mediaFiles.thumbnailKey,
      node: storageNodes,
    })
    .from(mediaFiles)
    .innerJoin(storageNodes, eq(mediaFiles.storageNodeId, storageNodes.id))
    .where(
      and(
        (await isWorkspaceAdmin(owner))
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
    try {
      const files = group.flatMap(({ id, key }) => (key ? [{ id, key }] : []));
      const urls = await createPresignedGetUrls(
        node,
        files.map((file) => file.key),
      );
      for (const [index, { id }] of files.entries())
        items.push({ id, url: urls[index] });
    } catch {
      webLogger.warn({ nodeId: node.id }, "Thumbnail signing failed");
    }
  }
  return { items, expiresIn: downloadUrlSeconds };
}
