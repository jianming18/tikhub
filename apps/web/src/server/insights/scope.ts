import { socialAccounts, users } from "@tikhub/db";
import {
  analyticsAccountListSchema,
  ERROR_CODES,
  type Platform,
  socialAccountStatusSchema,
} from "@tikhub/shared";
import { and, eq, ne } from "drizzle-orm";
import { webDb } from "../database";
import { ApiFailure } from "../http";

export async function getAnalyticsAccounts() {
  const t = socialAccounts;
  const rows = await webDb()
    .select({
      id: t.id,
      platform: t.platform,
      displayName: t.displayName,
      username: t.username,
      avatarUrl: t.avatarUrl,
      status: t.status,
      lastSyncedAt: t.lastSyncedAt,
      profile: { alias: t.alias },
      owner: { id: users.id, name: users.name, email: users.email },
    })
    .from(t)
    .innerJoin(users, eq(users.id, t.userId))
    .where(ne(t.status, socialAccountStatusSchema.enum.disconnected))
    .orderBy(users.id, t.id);
  return analyticsAccountListSchema.parse(
    rows.map((row) => ({
      ...row,
      lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
    })),
  );
}

export function insightNotFound() {
  return new ApiFailure(ERROR_CODES.NOT_FOUND, "Resource not found");
}

export async function insightAccounts(
  owner: string,
  query: { platform?: Platform; socialAccountId?: string; scope?: "all" },
) {
  const t = socialAccounts;
  const rows = await webDb()
    .select({
      id: t.id,
      platform: t.platform,
      lastSyncedAt: t.lastSyncedAt,
      lastSyncFailedAt: t.lastSyncFailedAt,
      status: t.status,
      updatedAt: t.updatedAt,
    })
    .from(t)
    .where(
      and(
        query.scope === "all"
          ? ne(t.status, socialAccountStatusSchema.enum.disconnected)
          : eq(t.userId, owner),
        query.socialAccountId ? eq(t.id, query.socialAccountId) : undefined,
      ),
    );
  if (query.socialAccountId && !rows.length) throw insightNotFound();
  if (
    query.socialAccountId &&
    query.platform &&
    rows[0]?.platform !== query.platform
  )
    throw new ApiFailure(
      ERROR_CODES.VALIDATION_ERROR,
      "Account and platform do not match",
    );
  return rows.filter(
    ({ platform }) => !query.platform || platform === query.platform,
  );
}

export type InsightAccount = Awaited<
  ReturnType<typeof insightAccounts>
>[number];
