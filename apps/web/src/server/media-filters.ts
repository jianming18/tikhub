import {
  jobState,
  jobs,
  jobType,
  mediaFiles,
  mediaFileTags,
  publishRecords,
  socialAccounts,
} from "@tikhub/db";
import {
  type MediaQuery,
  mediaFileStatusSchema,
  mediaQuickFilterSchema,
  publishStatusSchema,
} from "@tikhub/shared";
import {
  and,
  eq,
  exists,
  ilike,
  isNotNull,
  isNull,
  ne,
  not,
  type SQL,
  sql,
} from "drizzle-orm";
import { escapeLike, webDb } from "./database";
import { assertCollection } from "./governance-collections";

type Filters = Pick<
  MediaQuery,
  "folderId" | "tagId" | "status" | "search" | "quick"
>;
const quick = mediaQuickFilterSchema.enum;

export const queuedPublishJob = and(
  eq(jobs.dedupeKey, sql`'publish:' || ${publishRecords.id}`),
  eq(jobs.type, jobType.publish_video),
  eq(jobs.status, jobState.queued),
);

export function scheduledMedia(owner: string | null, condition: SQL) {
  return webDb()
    .select({
      mediaFileId: publishRecords.mediaFileId,
      id: publishRecords.id,
      scheduledAt: publishRecords.scheduledAt,
      version: publishRecords.version,
      scheduleTimeZone: publishRecords.scheduleTimeZone,
      account: {
        id: socialAccounts.id,
        displayName: socialAccounts.displayName,
        platform: socialAccounts.platform,
      },
    })
    .from(publishRecords)
    .innerJoin(jobs, queuedPublishJob)
    .innerJoin(
      socialAccounts,
      and(
        eq(socialAccounts.id, publishRecords.socialAccountId),
        eq(socialAccounts.userId, publishRecords.userId),
      ),
    )
    .where(
      and(
        owner === null ? undefined : eq(publishRecords.userId, owner),
        eq(publishRecords.status, publishStatusSchema.enum.queued),
        isNotNull(publishRecords.scheduledAt),
        condition,
      ),
    );
}

export async function mediaFilters(owner: string | null, filters: Filters) {
  const { folderId, tagId, search, status } = filters;
  const db = webDb();
  if (owner !== null && folderId && folderId !== "root")
    await assertCollection(db, "folders", owner, folderId);
  if (owner !== null && tagId) await assertCollection(db, "tags", owner, tagId);
  const fileSearch = search && escapeLike(search);
  const reference = (state: (typeof publishStatusSchema.options)[number]) =>
    exists(
      db
        .select({ id: publishRecords.id })
        .from(publishRecords)
        .where(
          and(
            eq(publishRecords.userId, mediaFiles.userId),
            eq(publishRecords.mediaFileId, mediaFiles.id),
            eq(publishRecords.status, state),
          ),
        ),
    );
  const published = reference(publishStatusSchema.enum.published);
  const scheduled = exists(
    scheduledMedia(owner, eq(publishRecords.mediaFileId, mediaFiles.id)),
  );
  const shortcuts = {
    [quick.published]: published,
    [quick.unpublished]: and(not(published), not(scheduled)),
    [quick.scheduled]: and(not(published), scheduled),
    [quick.failed]: reference(publishStatusSchema.enum.failed),
  };
  return and(
    owner === null
      ? isNotNull(mediaFiles.userId)
      : eq(mediaFiles.userId, owner),
    isNull(mediaFiles.coverForId),
    status
      ? eq(mediaFiles.status, status)
      : ne(mediaFiles.status, mediaFileStatusSchema.enum.deleted),
    folderId === "root"
      ? isNull(mediaFiles.folderId)
      : folderId
        ? eq(mediaFiles.folderId, folderId)
        : undefined,
    tagId
      ? exists(
          db
            .select({ id: mediaFileTags.tagId })
            .from(mediaFileTags)
            .where(
              and(
                eq(mediaFileTags.userId, mediaFiles.userId),
                eq(mediaFileTags.mediaFileId, mediaFiles.id),
                eq(mediaFileTags.tagId, tagId),
              ),
            ),
        )
      : undefined,
    fileSearch
      ? ilike(mediaFiles.originalFilename, `%${fileSearch}%`)
      : undefined,
    filters.quick ? shortcuts[filters.quick] : undefined,
  );
}
