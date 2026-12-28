import { Injectable } from "@nestjs/common";
import {
  assertMediaOwner,
  auditDelegation,
  cancelQueuedJobs,
  isWorkspaceAdmin,
  jobState,
  lockCover,
  lockUser,
  missingResource,
  paginate,
  publishKey,
  publishRecords,
  resourceOwner,
  scheduleMediaRetention,
  serializePublication,
  socialAccounts,
  withOwners,
} from "@tikhub/db";
import {
  ApiFailure,
  type CreatorInfo,
  ERROR_CODES,
  type PublishEdit,
  type PublishQuery,
  platformSchema,
  publishFields,
  publishStatusSchema,
  utcDay,
} from "@tikhub/shared";
import { and, count, eq, ne, sql } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";
import { PublishCreatorService } from "./publish-creator.service.js";
import { PublishGroupsService } from "./publish-groups.service.js";
import { PublishSchedulingService } from "./publish-scheduling.service.js";
import {
  readSource,
  serializePublicationTarget,
} from "./publish-target-data.js";

const state = publishStatusSchema.enum;

function invalidState(): never {
  throw new ApiFailure(
    ERROR_CODES.INVALID_STATE_TRANSITION,
    "Publication cannot be changed in its current state",
  );
}

function copyFor(
  input: PublishEdit,
  platform: (typeof publishRecords.$inferSelect)["platform"],
) {
  const { title, description, tags } = input;
  const params = input.platformParams[platform];
  if (!params)
    throw new ApiFailure(
      ERROR_CODES.VALIDATION_ERROR,
      "Target platform parameters are required",
    );
  const copy =
    platform === platformSchema.enum.tiktok
      ? {
          caption: description,
          hashtags: tags,
          title,
          description,
          tags,
        }
      : { title, description, tags, caption: null, hashtags: null };
  return { ...copy, platformParams: { [platform]: params } };
}

function validateDirect(
  input: PublishEdit,
  platform: keyof PublishEdit["platformParams"],
  duration: number | null,
  creator?: CreatorInfo,
) {
  const copy = copyFor(input, platform);
  const [field] = publishFields(
    platform,
    input.platformParams,
    copy,
    duration,
    creator,
  );
  if (field)
    throw new ApiFailure(
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid platform settings",
      { field },
    );
}

const ownedRecord = (userId: string, id: string) =>
  and(eq(publishRecords.userId, userId), eq(publishRecords.id, id));

function expectRecord(row: typeof publishRecords.$inferSelect | undefined) {
  if (!row)
    throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Publication was not found");
  return row;
}

@Injectable()
export class PublishingService {
  constructor(
    private readonly database: DatabaseService,
    private readonly creator: PublishCreatorService,
    private readonly groups: PublishGroupsService,
    private readonly scheduling: PublishSchedulingService,
  ) {}

  async getPublication(actor: string, id: string) {
    const db = this.database.getDb();
    const owner = await resourceOwner(actor, publishRecords, id, db);
    const [row] = await db
      .select()
      .from(publishRecords)
      .where(ownedRecord(owner, id));
    return (
      await withOwners(
        [serializePublicationTarget(expectRecord(row))],
        await isWorkspaceAdmin(actor, db),
        db,
      )
    )[0];
  }

  async publicationFilters(
    owner: string,
    query: Omit<PublishQuery, "page" | "pageSize">,
    scope: "history" | "all",
    admin = false,
  ) {
    const db = this.database.getDb();
    if (!admin && query.mediaFileId)
      await assertMediaOwner(owner, query.mediaFileId, db);
    if (!admin && query.socialAccountId) {
      const [account] = await db
        .select({ id: socialAccounts.id, platform: socialAccounts.platform })
        .from(socialAccounts)
        .where(
          and(
            eq(socialAccounts.id, query.socialAccountId),
            eq(socialAccounts.userId, owner),
          ),
        );
      if (!account) throw missingResource();
    }

    return and(
      admin ? undefined : eq(publishRecords.userId, owner),
      scope === "history"
        ? ne(publishRecords.status, publishStatusSchema.enum.draft)
        : undefined,
      query.mediaFileId
        ? eq(publishRecords.mediaFileId, query.mediaFileId)
        : undefined,
      query.status ? eq(publishRecords.status, query.status) : undefined,
      query.platform ? eq(publishRecords.platform, query.platform) : undefined,
      query.socialAccountId
        ? eq(publishRecords.socialAccountId, query.socialAccountId)
        : undefined,
    );
  }

  async listPublications(owner: string, query: PublishQuery) {
    const db = this.database.getDb();
    const admin = await isWorkspaceAdmin(owner, db);
    const where = await this.publicationFilters(
      owner,
      query,
      query.groupBy ? "history" : "all",
      admin,
    );
    if (query.groupBy) {
      const { rows, total } = await this.groups.publishGroupPage(
        where,
        query,
        publishRecords.createdAt,
      );
      return paginate(
        await withOwners(
          rows.map(({ record }) => serializePublicationTarget(record)),
          admin,
          db,
        ),
        total,
        query,
      );
    }
    const [[{ total }], rows] = await Promise.all([
      db.select({ total: count() }).from(publishRecords).where(where),
      db
        .select()
        .from(publishRecords)
        .where(where)
        .orderBy(
          sql`${publishRecords.createdAt} desc nulls last`,
          sql`${publishRecords.id} desc nulls last`,
        )
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
    ]);
    return paginate(
      await withOwners(rows.map(serializePublicationTarget), admin, db),
      total,
      query,
    );
  }

  async changePublication(actor: string, id: string, input?: PublishEdit) {
    const db = this.database.getDb();
    const owner = await resourceOwner(actor, publishRecords, id, db);
    const [before] = input
      ? await db.select().from(publishRecords).where(ownedRecord(owner, id))
      : [];
    const creator =
      before?.status === state.queued &&
      before.platform === platformSchema.enum.tiktok
        ? await this.creator.creatorFor(owner, before.socialAccountId)
        : undefined;
    return db.transaction(async (tx) => {
      await lockUser(tx, owner);
      const { record, job } = await this.scheduling.lockOwnedPublication(
        tx,
        owner,
        id,
      );
      if (!input && record.status === state.cancelled)
        return serializePublication(record);
      if (
        record.status !== state.draft &&
        (input
          ? !this.scheduling.canReschedulePublication(record.status, job)
          : record.status !== state.queued || job?.status !== jobState.queued)
      ) {
        if (
          input &&
          (record.status === state.running ||
            (record.status === state.queued &&
              !this.scheduling.canReschedulePublication(record.status, job)))
        ) {
          throw new ApiFailure(
            ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
            "Publication is already in progress",
          );
        }
        invalidState();
      }

      const now = new Date();
      if (!input) {
        await auditDelegation(
          tx,
          actor,
          owner,
          "cancel_publication",
          "publication",
          id,
        );
        await cancelQueuedJobs(tx, [publishKey(id)]);
        const [cancelled] = await tx
          .update(publishRecords)
          .set({
            status: state.cancelled,
            updatedAt: now,
            scheduledAt: record.scheduledAt ?? now,
            quotaDate: record.quotaDate ?? utcDay(record.scheduledAt ?? now),
          })
          .where(ownedRecord(owner, id))
          .returning();
        if (record.status === state.queued)
          await scheduleMediaRetention(tx, cancelled.mediaFileId);
        return serializePublication(cancelled);
      }

      const scheduledAt = input.scheduledAt
        ? new Date(input.scheduledAt)
        : record.scheduledAt;
      const changed =
        scheduledAt && scheduledAt.getTime() !== record.scheduledAt?.getTime();
      if (changed) {
        if (record.status !== state.draft) invalidState();
        this.scheduling.assertScheduleLead(scheduledAt, now);
      }
      await lockCover(
        tx,
        owner,
        record.mediaFileId,
        input.platformParams.youtube?.coverFileId,
      );
      if (record.status === state.queued) {
        if (before?.version !== record.version) invalidState();
        const source = await readSource(
          tx,
          owner,
          record.mediaFileId,
          record.socialAccountId,
          true,
        );
        if (!source.accountReady || !source.mediaReady) invalidState();
        validateDirect(input, record.platform, source.durationSeconds, creator);
      }
      await auditDelegation(
        tx,
        actor,
        owner,
        "edit_publication",
        "publication",
        id,
      );
      const [updated] = await tx
        .update(publishRecords)
        .set({
          ...copyFor(input, record.platform),
          ...(changed ? { scheduledAt, scheduleTimeZone: "UTC" } : {}),
          updatedAt: now,
        })
        .where(ownedRecord(owner, id))
        .returning();
      return serializePublication(updated);
    });
  }
}
