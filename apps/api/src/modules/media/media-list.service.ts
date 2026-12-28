import { Injectable } from "@nestjs/common";
import {
  isWorkspaceAdmin,
  jobs,
  jobType,
  mediaFiles,
  paginate,
  publishRecords,
  withOwners,
} from "@tikhub/db";
import {
  ApiFailure,
  ERROR_CODES,
  inspectionSchema,
  type MediaListItem,
  type MediaQuery,
  mediaFileStatusSchema,
  mediaSortSchema,
  type ProfileUser,
  publishStatusSchema,
  userRoleSchema,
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
import { DatabaseService } from "../../common/database.service.js";
import { mediaFilters, scheduledMedia } from "./media-filters.js";
import { MediaOrganizationService } from "./media-organization.service.js";

const deleted = mediaFileStatusSchema.enum.deleted;

@Injectable()
export class MediaListService {
  constructor(
    private readonly database: DatabaseService,
    private readonly organization: MediaOrganizationService,
  ) {}

  async getMediaFile(owner: string, id: string) {
    const db = this.database.getDb();
    const admin = await isWorkspaceAdmin(owner, db);
    const [file] = await db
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
    return (
      await this.mediaWithSchedules(admin ? null : owner, [file], admin)
    )[0];
  }

  async listMedia(owner: string, query: MediaQuery) {
    const db = this.database.getDb();
    const admin = await isWorkspaceAdmin(owner, db);
    if (!admin && query.ownerId)
      throw new ApiFailure(
        ERROR_CODES.FORBIDDEN,
        "Administrator access required",
      );
    const scope = admin ? (query.ownerId ?? null) : owner;
    const where = await mediaFilters(db, scope, query);
    const sort = mediaSortSchema.enum;
    const order =
      query.sort === sort.oldest
        ? [asc(mediaFiles.createdAt), asc(mediaFiles.id)]
        : [
            ...(query.sort === sort.largest
              ? [desc(mediaFiles.sizeBytes)]
              : []),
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

    return paginate(
      await this.mediaWithSchedules(scope, rows, admin),
      total,
      query,
    );
  }

  private async mediaWithSchedules(
    owner: string | null,
    rows: (typeof mediaFiles.$inferSelect)[],
    admin: boolean,
  ) {
    const db = this.database.getDb();
    const queued = publishStatusSchema.enum.queued;
    const [schedules, extras] = await Promise.all([
      scheduledMedia(
        db,
        owner,
        inArray(
          publishRecords.mediaFileId,
          rows.map(({ id }) => id),
        ),
      ).orderBy(asc(publishRecords.scheduledAt), asc(publishRecords.id)),
      this.organization.mediaExtras(owner, rows),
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
      db,
    );
  }

  async inspection(user: ProfileUser, id: string) {
    const db = this.database.getDb();
    const [result] = await db
      .select({
        status: jobs.status,
        key: mediaFiles.thumbnailKey,
        pending: mediaFiles.thumbnailPending,
      })
      .from(mediaFiles)
      .leftJoin(
        jobs,
        and(
          eq(jobs.type, jobType.inspect_media),
          eq(jobs.dedupeKey, `inspect:${id}`),
        ),
      )
      .where(
        and(
          user.role === userRoleSchema.enum.admin
            ? undefined
            : eq(mediaFiles.userId, user.id),
          eq(mediaFiles.id, id),
          eq(mediaFiles.status, mediaFileStatusSchema.enum.ready),
          isNull(mediaFiles.coverForId),
        ),
      )
      .orderBy(desc(jobs.createdAt))
      .limit(1);
    if (!result) throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Video not found");
    return inspectionSchema.parse({
      status: result.status,
      hasCover: !!result.key && !result.pending,
    });
  }
}
