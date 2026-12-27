import { mediaFiles, publishRecords } from "@tikhub/db";
import {
  ERROR_CODES,
  type MediaListItem,
  type MediaQuery,
  mediaFileStatusSchema,
  mediaSortSchema,
  publishStatusSchema,
} from "@tikhub/shared";
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
} from "drizzle-orm";
import { webDb } from "./database";
import { ApiFailure } from "./http";
import { mediaFilters, scheduledMedia } from "./media-filters";
import { mediaExtras } from "./media-organization";
import { isWorkspaceAdmin, withOwners } from "./resource-owner";
import { paginate } from "./serialization";

const deleted = mediaFileStatusSchema.enum.deleted;

export async function getMediaFile(owner: string, id: string) {
  const admin = await isWorkspaceAdmin(owner);
  const [file] = await webDb()
    .select()
    .from(mediaFiles)
    .where(
      and(
        admin ? isNotNull(mediaFiles.userId) : eq(mediaFiles.userId, owner),
        isNull(mediaFiles.coverForId),
        eq(mediaFiles.id, id),
        ne(mediaFiles.status, deleted),
      ),
    );
  if (!file)
    throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Video file was not found");
  return (await mediaWithSchedules(admin ? null : owner, [file], admin))[0];
}

export async function listMedia(owner: string, query: MediaQuery) {
  const db = webDb();
  const admin = await isWorkspaceAdmin(owner);
  if (!admin && query.ownerId)
    throw new ApiFailure(
      ERROR_CODES.FORBIDDEN,
      "Administrator access required",
    );
  const scope = admin ? (query.ownerId ?? null) : owner;
  const where = await mediaFilters(scope, query);
  const sort = mediaSortSchema.enum;
  const order =
    query.sort === sort.oldest
      ? [asc(mediaFiles.createdAt), asc(mediaFiles.id)]
      : [
          ...(query.sort === sort.largest ? [desc(mediaFiles.sizeBytes)] : []),
          desc(mediaFiles.createdAt),
          desc(mediaFiles.id),
        ];
  const [[{ total }], rows] = await Promise.all([
    db.select({ total: count() }).from(mediaFiles).where(where),
    db
      .select()
      .from(mediaFiles)
      .where(where)
      .orderBy(...order)
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
  ]);
  if (!rows.length) return paginate<MediaListItem>([], total, query);

  return paginate(await mediaWithSchedules(scope, rows, admin), total, query);
}

async function mediaWithSchedules(
  owner: string | null,
  rows: (typeof mediaFiles.$inferSelect)[],
  admin: boolean,
) {
  const queued = publishStatusSchema.enum.queued;
  const [schedules, extras] = await Promise.all([
    scheduledMedia(
      owner,
      inArray(
        publishRecords.mediaFileId,
        rows.map(({ id }) => id),
      ),
    ).orderBy(asc(publishRecords.scheduledAt), asc(publishRecords.id)),
    mediaExtras(owner, rows),
  ]);

  const byMedia = new Map<string, MediaListItem["scheduledJobs"]>();
  for (const {
    id,
    mediaFileId,
    scheduledAt,
    version,
    scheduleTimeZone,
    account,
  } of schedules) {
    if (!scheduledAt) continue;
    const entries = byMedia.get(mediaFileId) ?? [];
    entries.push({
      version,
      scheduleTimeZone,
      id,
      scheduledAt: scheduledAt.toISOString(),
      status: queued,
      targetAccounts: [account],
    });
    byMedia.set(mediaFileId, entries);
  }
  return withOwners(
    extras.map(
      (row): MediaListItem => ({
        ...row,
        scheduledJobs: byMedia.get(row.id) ?? [],
      }),
    ),
    admin,
  );
}
