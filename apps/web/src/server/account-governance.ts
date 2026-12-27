import { jobs, publishRecords, socialAccounts } from "@tikhub/db";
import {
  type AccountProfile,
  accountProfileSchema,
  ERROR_CODES,
  publishStatusSchema,
  socialAccountStatusSchema,
} from "@tikhub/shared";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { lockAccountOwner } from "./accounts";
import { webDb } from "./database";
import { assertCollection, missingResource } from "./governance-collections";
import { ApiFailure } from "./http";
import { queuedPublishJob } from "./media-filters";
import { isWorkspaceAdmin } from "./resource-owner";
import { accountProfile } from "./serialization";
import { parseInput } from "./user-route";

const accountStatus = socialAccountStatusSchema.enum;
const publishStatus = publishStatusSchema.enum;

export function updateAccountProfile(
  actorId: string,
  id: string,
  patch: Partial<AccountProfile>,
) {
  return webDb().transaction(async (tx) => {
    const owner = await lockAccountOwner(tx, actorId, id, "update_account");
    const where = and(
      eq(socialAccounts.userId, owner),
      eq(socialAccounts.id, id),
    );
    const [account] = await tx
      .select()
      .from(socialAccounts)
      .where(where)
      .for("update");
    if (!account) throw missingResource();
    const profile = parseInput(accountProfileSchema, {
      ...accountProfile(account),
      ...patch,
    });
    if (profile.groupId)
      await assertCollection(tx, "groups", owner, profile.groupId);
    await tx
      .update(socialAccounts)
      .set({ ...profile, updatedAt: new Date() })
      .where(where);
    return { id, profile };
  });
}

export async function getAccountDetails(actorId: string, id: string) {
  const db = webDb();
  const siteWide = await isWorkspaceAdmin(actorId, db);
  const [row] = await db
    .select()
    .from(socialAccounts)
    .where(
      and(
        siteWide ? undefined : eq(socialAccounts.userId, actorId),
        eq(socialAccounts.id, id),
      ),
    );
  if (!row) throw missingResource();
  const owner = row.userId;
  const { platform, username, displayName, avatarUrl, status } = row;
  const summary = {
    id: publishRecords.id,
    mediaFileId: publishRecords.mediaFileId,
    status: publishRecords.status,
    scheduledAt: publishRecords.scheduledAt,
    updatedAt: publishRecords.updatedAt,
  };
  const filter = and(
    eq(publishRecords.userId, owner),
    eq(publishRecords.socialAccountId, id),
  );
  const [recent, upcoming] = await Promise.all([
    db
      .select(summary)
      .from(publishRecords)
      .where(and(filter, ne(publishRecords.status, publishStatus.draft)))
      .orderBy(desc(publishRecords.updatedAt), desc(publishRecords.id))
      .limit(10),
    db
      .select(summary)
      .from(publishRecords)
      .innerJoin(jobs, queuedPublishJob)
      .where(and(filter, eq(publishRecords.status, publishStatus.queued)))
      .orderBy(asc(publishRecords.scheduledAt), asc(publishRecords.id))
      .limit(10),
  ]);
  const serialize = (publish: (typeof recent)[number]) => ({
    ...publish,
    scheduledAt: publish.scheduledAt?.toISOString() ?? null,
    updatedAt: publish.updatedAt.toISOString(),
  });
  return {
    account: { id, platform, username, displayName, avatarUrl, status },
    profile: accountProfile(row),
    sync: {
      historyPending: row.videoCursor !== null,
      lastSyncFailedAt: row.lastSyncFailedAt?.toISOString() ?? null,
      lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
      nextSyncAt: row.nextSyncAt?.toISOString() ?? null,
    },
    authorization: {
      status,
      grantedScopes: row.grantedScopes,
      expiresAt: row.tokenExpiresAt?.toISOString() ?? null,
      canReauthorize: status !== accountStatus.disconnected,
    },
    recentPublishes: recent.map(serialize),
    upcomingPublishes: upcoming.map(serialize),
  };
}

export function setAccountPause(actorId: string, id: string, paused: boolean) {
  return webDb().transaction(async (tx) => {
    const owner = await lockAccountOwner(
      tx,
      actorId,
      id,
      paused ? "pause_account" : "resume_account",
    );
    const where = and(
      eq(socialAccounts.userId, owner),
      eq(socialAccounts.id, id),
      ne(socialAccounts.status, accountStatus.disconnected),
    );
    const [account] = await tx
      .select()
      .from(socialAccounts)
      .where(where)
      .for("update");
    if (!account) throw missingResource();
    if (account.paused === paused) return null;
    if (paused) {
      const [pending] = await tx
        .select({ id: publishRecords.id })
        .from(publishRecords)
        .where(
          and(
            eq(publishRecords.userId, owner),
            eq(publishRecords.socialAccountId, id),
            inArray(publishRecords.status, [
              publishStatus.queued,
              publishStatus.running,
            ]),
          ),
        )
        .limit(1);
      if (pending)
        throw new ApiFailure(
          ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
          "Publication queued or running",
        );
    }
    await tx
      .update(socialAccounts)
      .set({
        paused,
        nextSyncAt:
          paused || account.status !== accountStatus.active ? null : new Date(),
        updatedAt: new Date(),
      })
      .where(where);
    return null;
  });
}
