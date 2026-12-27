import {
  type bulkDeleteSchema,
  type bulkMoveSchema,
  type bulkTagsSchema,
  jobStatusSchema,
  type MediaFile,
  type MediaQuery,
  mediaFileStatusSchema,
  type mediaOrganizationPatchSchema,
  mediaQuickFilterSchema,
  mediaSortSchema,
  publishStatusSchema,
} from "@tikhub/shared";
import type { z } from "zod";
import { mediaFiles, previewCovers, publishRecords, workspace } from "./data";
import { mockCollectionExists } from "./governance-collections";
import { removeMediaFile } from "./media-actions";
import { uploadedMockThumbnail } from "./media-thumbnails";
import { mockThumbnailUrl } from "./preview-clip";
import { mockPublicationTarget } from "./publish-targets";
import {
  accountsOwnedBy,
  invalidState,
  mockAdmin,
  notFound,
  ok,
  publicationJob,
} from "./workspace";

const state = mediaFileStatusSchema.enum;
const status = publishStatusSchema.enum;
const quick = mediaQuickFilterSchema.enum;

function currentOrganization(id: string) {
  return (
    workspace.mediaOrganization.get(id) ?? {
      folderId: null,
      tagIds: [],
    }
  );
}

export function mockMediaExtra(file: MediaFile) {
  const published = publishRecords.filter(
    (record) =>
      record.userId === file.userId &&
      record.mediaFileId === file.id &&
      record.status === status.published,
  );
  return {
    ...file,
    ...currentOrganization(file.id),
    hasThumbnail: !!file.thumbnailKey || hasMockThumbnail(file.id),
    publishedCount: published.length,
    publishedPlatforms: [
      ...new Set(published.map((record) => record.platform)),
    ].sort(),
  };
}

export function mockScheduledJobs(owner: string, mediaId: string) {
  const accounts = accountsOwnedBy(owner);
  return publishRecords
    .filter(
      (record) =>
        record.userId === owner &&
        record.mediaFileId === mediaId &&
        record.status === status.queued &&
        !!record.scheduledAt &&
        publicationJob(record.id)?.status === jobStatusSchema.enum.queued,
    )
    .flatMap((record) => {
      const { id, scheduledAt, socialAccountId, version, scheduleTimeZone } =
        mockPublicationTarget(record);
      const account = accounts.find(({ id }) => id === socialAccountId);
      if (!account) return [];
      const { id: accountId, displayName, platform } = account;
      return [
        {
          id,
          scheduledAt,
          version,
          scheduleTimeZone,
          status: status.queued,
          targetAccounts: [{ id: accountId, displayName, platform }],
        },
      ];
    })
    .sort(
      (a, b) =>
        a.scheduledAt.localeCompare(b.scheduledAt) || a.id.localeCompare(b.id),
    );
}

export function mockMediaFilters(
  owner: string | null,
  query: Pick<
    MediaQuery,
    "folderId" | "tagId" | "status" | "quick" | "search" | "sort"
  >,
) {
  if (
    owner !== null &&
    query.folderId &&
    query.folderId !== "root" &&
    !mockCollectionExists("folders", owner, query.folderId)
  )
    return notFound();
  if (
    owner !== null &&
    query.tagId &&
    !mockCollectionExists("tags", owner, query.tagId)
  )
    return notFound();
  const search = query.search?.toLowerCase();
  return ok(
    mediaFiles
      .filter((file) => {
        if (
          !file.userId ||
          (owner !== null && file.userId !== owner) ||
          (query.status
            ? file.status !== query.status
            : file.status === state.deleted)
        )
          return false;
        const organization = currentOrganization(file.id);
        if (
          query.folderId &&
          organization.folderId !==
            (query.folderId === "root" ? null : query.folderId)
        )
          return false;
        if (query.tagId && !organization.tagIds.includes(query.tagId))
          return false;
        if (search && !file.originalFilename.toLowerCase().includes(search))
          return false;
        if (!query.quick) return true;
        const has = (value: (typeof status)[keyof typeof status]) =>
          publishRecords.some(
            (row) =>
              row.userId === file.userId &&
              row.mediaFileId === file.id &&
              row.status === value,
          );
        if (query.quick === quick.failed) return has(status.failed);
        if (has(status.published)) return query.quick === quick.published;
        return (
          query.quick ===
          (mockScheduledJobs(file.userId, file.id).length
            ? quick.scheduled
            : quick.unpublished)
        );
      })
      .sort((a, b) => {
        const byDate =
          b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
        if (query.sort === mediaSortSchema.enum.oldest) return -byDate;
        if (query.sort === mediaSortSchema.enum.largest)
          return b.sizeBytes - a.sizeBytes || byDate;
        return byDate;
      }),
  );
}

function validOrganization(
  owner: string,
  folderId?: string | null,
  tags: string[] = [],
) {
  return (
    (!folderId || mockCollectionExists("folders", owner, folderId)) &&
    tags.every((tag) => mockCollectionExists("tags", owner, tag))
  );
}

export function mockOrganizeMedia(
  owner: string,
  id: string,
  patch: z.infer<typeof mediaOrganizationPatchSchema>,
) {
  const file = mediaFiles.find(
    (row) =>
      (row.userId === owner || mockAdmin(owner)) &&
      row.id === id &&
      row.status !== state.deleted,
  );
  if (
    !file?.userId ||
    !validOrganization(file.userId, patch.folderId, patch.tagIds)
  )
    return notFound();
  if (file.status === state.deleting) return invalidState();
  const entry = { ...currentOrganization(id), ...patch };
  workspace.mediaOrganization.set(id, entry);
  return ok({ id, ...entry });
}

export function mockMoveMedia(
  owner: string,
  input: z.infer<typeof bulkMoveSchema>,
) {
  if (!mockAdmin(owner) && !validOrganization(owner, input.folderId))
    return notFound();
  return ok({
    results: input.mediaFileIds.map((id) => {
      const result = mockOrganizeMedia(owner, id, { folderId: input.folderId });
      return result.ok
        ? { id, folderId: result.data.folderId }
        : { id, error: result.error };
    }),
  });
}

export function mockTagMedia(
  owner: string,
  input: z.infer<typeof bulkTagsSchema>,
) {
  if (
    !mockAdmin(owner) &&
    !validOrganization(owner, null, [...input.addTagIds, ...input.removeTagIds])
  )
    return notFound();
  return ok({
    results: input.mediaFileIds.map((id) => {
      const tags = new Set([
        ...currentOrganization(id).tagIds,
        ...input.addTagIds,
      ]);
      for (const remove of input.removeTagIds) tags.delete(remove);
      const result = mockOrganizeMedia(owner, id, { tagIds: [...tags].sort() });
      return result.ok
        ? { id, tagIds: result.data.tagIds }
        : { id, error: result.error };
    }),
  });
}

export function mockDeleteMediaBatch(
  owner: string,
  input: z.infer<typeof bulkDeleteSchema>,
) {
  return ok({
    results: input.mediaFileIds.map((id) => {
      const file = mediaFiles.find(
        (row) => (row.userId === owner || mockAdmin(owner)) && row.id === id,
      );
      const result = file
        ? file.status === state.deleted
          ? ok(null)
          : removeMediaFile(file)
        : notFound();
      return result.ok
        ? { id, cleanupStatus: state.deleted }
        : { id, error: result.error };
    }),
  });
}

function hasMockThumbnail(id: string) {
  return (
    previewCovers.has(id) ||
    id === "media-alex-city" ||
    id === "media-jamie-light"
  );
}

export function mockThumbnails(owner: string, ids: string[]) {
  const requested = new Set(ids);
  const items = mediaFiles.flatMap(({ id, userId, status }) => {
    if (
      (userId !== owner && !mockAdmin(owner)) ||
      status !== state.ready ||
      !requested.has(id)
    )
      return [];
    const url =
      uploadedMockThumbnail(id) ??
      previewCovers.get(id) ??
      (hasMockThumbnail(id) ? mockThumbnailUrl : undefined);
    return url ? [{ id, url }] : [];
  });
  return ok({ items, expiresIn: 300 });
}
