import {
  ApiFailure,
  billablePublishStatuses,
  ERROR_CODES,
  mediaFileStatusSchema,
  socialAccountStatusSchema,
  userStatusSchema,
} from "@tikhub/shared";
import { and, count, eq, inArray, ne, sql } from "drizzle-orm";
import type { Db } from "./client.js";
import type { Transaction } from "./queue.js";
import {
  mediaFiles,
  publishRecords,
  quotaTiers,
  socialAccounts,
  users,
} from "./schema/index.js";
import { mediaStorageBytes } from "./storage-accounting.js";

export type Reader = Pick<Db, "select">;

export async function lockUser(tx: Transaction, id: string) {
  const [user] = await tx
    .select()
    .from(users)
    .where(eq(users.id, id))
    .for("update");
  if (!user)
    throw new ApiFailure(ERROR_CODES.UNAUTHORIZED, "A session is required");
  if (user.status === userStatusSchema.enum.disabled) {
    throw new ApiFailure(ERROR_CODES.USER_DISABLED, "User account is disabled");
  }
  return user;
}

export async function userTier(db: Reader, id: string) {
  const [tier] = await db
    .select()
    .from(quotaTiers)
    .where(eq(quotaTiers.id, id));
  if (!tier)
    throw new ApiFailure(
      ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
      "Quota tier is missing",
    );
  return tier;
}

const connected = ne(
  socialAccounts.status,
  socialAccountStatusSchema.enum.disconnected,
);
const billable = (date: string) =>
  and(
    eq(publishRecords.quotaDate, date),
    inArray(publishRecords.status, billablePublishStatuses),
  );
const stored = ne(mediaFiles.status, mediaFileStatusSchema.enum.deleted);
const storageTotals = {
  total: sql<bigint>`coalesce(sum(${mediaStorageBytes}), 0)`.mapWith(BigInt),
  largest: sql<bigint>`coalesce(max(${mediaFiles.sizeBytes}), 0)`.mapWith(
    BigInt,
  ),
};

export function userStorageTotals(db: Reader) {
  return db
    .select({
      userId: mediaFiles.userId,
      bytes: storageTotals.total.as("bytes"),
    })
    .from(mediaFiles)
    .where(stored)
    .groupBy(mediaFiles.userId)
    .as("storage_usage");
}

export async function pageUsage(db: Reader, ids: string[], date: string) {
  const [accounts, publications, files] = ids.length
    ? await Promise.all([
        db
          .select({ id: socialAccounts.userId, used: count() })
          .from(socialAccounts)
          .where(and(inArray(socialAccounts.userId, ids), connected))
          .groupBy(socialAccounts.userId),
        db
          .select({ id: publishRecords.userId, used: count() })
          .from(publishRecords)
          .where(and(inArray(publishRecords.userId, ids), billable(date)))
          .groupBy(publishRecords.userId),
        db
          .select({ id: mediaFiles.userId, ...storageTotals })
          .from(mediaFiles)
          .where(and(inArray(mediaFiles.userId, ids), stored))
          .groupBy(mediaFiles.userId),
      ])
    : [[], [], []];
  const byAccount = new Map(accounts.map((row) => [row.id, row.used]));
  const byPublication = new Map(publications.map((row) => [row.id, row.used]));
  const byFile = new Map(files.map((row) => [row.id, row]));
  return (id: string) => ({
    connectedAccounts: byAccount.get(id) ?? 0,
    dailyPublishes: byPublication.get(id) ?? 0,
    storageBytes: Number(byFile.get(id)?.total ?? 0),
    largestFileBytes: Number(byFile.get(id)?.largest ?? 0),
  });
}

export async function accountUsage(db: Reader, id: string) {
  const [row] = await db
    .select({ used: count() })
    .from(socialAccounts)
    .where(and(eq(socialAccounts.userId, id), connected));
  return row.used;
}

export async function publishUsage(db: Reader, id: string, date: string) {
  const [row] = await db
    .select({ used: count() })
    .from(publishRecords)
    .where(and(eq(publishRecords.userId, id), billable(date)));
  return row.used;
}

export async function storageUsage(db: Reader, id: string, exclude?: string) {
  const [row] = await db
    .select(storageTotals)
    .from(mediaFiles)
    .where(
      and(
        eq(mediaFiles.userId, id),
        stored,
        exclude === undefined ? undefined : ne(mediaFiles.id, exclude),
      ),
    );
  return row;
}

export async function assertDailyPublishQuota(
  db: Reader,
  owner: string,
  tierId: string | null,
  day: string,
) {
  if (tierId === null) return null;
  const tier = await userTier(db, tierId);
  const used = await publishUsage(db, owner, day);
  if (used >= tier.maxDailyPublishes)
    throw new ApiFailure(
      ERROR_CODES.DAILY_PUBLISH_LIMIT_EXCEEDED,
      "Daily publishing limit exceeded",
      { quotaUtcDate: day, used, limit: tier.maxDailyPublishes },
    );
  return { used, limit: tier.maxDailyPublishes };
}

export async function checkStorageQuota(
  db: Reader,
  owner: string,
  tierId: string | null,
  bytes: bigint,
  thumbnailBytes: bigint,
  exclude?: string,
) {
  if (tierId === null) return null;
  const tier = await userTier(db, tierId);
  if (bytes > tier.maxFileSizeBytes)
    return new ApiFailure(
      ERROR_CODES.FILE_SIZE_LIMIT_EXCEEDED,
      "Video exceeds the single-file limit",
    );
  const { total } = await storageUsage(db, owner, exclude);
  if (bytes + thumbnailBytes + total > tier.maxStorageBytes)
    return new ApiFailure(
      ERROR_CODES.STORAGE_QUOTA_EXCEEDED,
      "Video exceeds the storage limit",
    );
  return null;
}

export async function assertStorageQuota(
  db: Reader,
  owner: string,
  tierId: string | null,
  bytes: bigint,
  thumbnailBytes: bigint,
  exclude?: string,
) {
  const failure = await checkStorageQuota(
    db,
    owner,
    tierId,
    bytes,
    thumbnailBytes,
    exclude,
  );
  if (failure) throw failure;
}
