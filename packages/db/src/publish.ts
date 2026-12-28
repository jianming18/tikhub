import {
  ApiFailure,
  ERROR_CODES,
  type PublishTarget,
  platformSchema,
} from "@tikhub/shared";
import { and, eq } from "drizzle-orm";
import { getDb } from "./client.js";
import type { Reader } from "./quota.js";
import { publishBatches, publishRecords } from "./schema/index.js";

type RecordRow = typeof publishRecords.$inferSelect;

export const ownedTarget = (owner: string, id: string) =>
  and(eq(publishRecords.userId, owner), eq(publishRecords.id, id));

export function toTarget(record: RecordRow): PublishTarget {
  const {
    caption,
    hashtags,
    title,
    description,
    tags,
    quotaDate,
    updatedAt,
    scheduledAt,
    ...rest
  } = record;
  return {
    id: rest.id,
    batchId: rest.batchId,
    version: rest.version,
    mediaFileId: rest.mediaFileId,
    socialAccountId: rest.socialAccountId,
    platform: rest.platform,
    status: rest.status,
    copy:
      rest.platform === platformSchema.enum.tiktok
        ? { caption, hashtags }
        : { title, description, tags },
    platformParams: rest.platformParams,
    scheduledAt: scheduledAt?.toISOString() ?? null,
    scheduleTimeZone: rest.scheduleTimeZone,
    quotaUtcDate: quotaDate,
    retryOfId: rest.retryOfId,
    updatedAt: updatedAt.toISOString(),
  };
}

export function readTarget(
  db: Reader,
  owner: string,
  id: string,
  lock = false,
) {
  const query = db.select().from(publishRecords).where(ownedTarget(owner, id));
  return lock ? query.for("update") : query;
}

export function missingTarget() {
  return new ApiFailure(
    ERROR_CODES.NOT_FOUND,
    "Publication target was not found",
  );
}

export function targetConflict(
  target: Pick<PublishTarget, "status" | "version">,
  retryTargetId?: string,
) {
  return new ApiFailure(
    ERROR_CODES.PUBLISH_TARGET_CONFLICT,
    "Publication target changed",
    {
      status: target.status,
      version: target.version,
      ...(retryTargetId ? { retryTargetId } : {}),
    },
  );
}

export function expectTarget(
  row: RecordRow | undefined,
  expectedVersion: number,
  status: RecordRow["status"],
  batchId?: string,
) {
  if (!row || (batchId !== undefined && row.batchId !== batchId))
    throw missingTarget();
  if (row.status !== status || row.version !== expectedVersion)
    throw targetConflict(row);
  return row;
}

export async function requireOwnedBatch(
  owner: string,
  batchId: string,
  db: Reader = getDb(),
) {
  const [batch] = await db
    .select({ id: publishBatches.id })
    .from(publishBatches)
    .where(
      and(eq(publishBatches.id, batchId), eq(publishBatches.userId, owner)),
    );
  if (!batch) throw missingTarget();
}
