import { randomUUID } from "node:crypto";
import {
  enqueue,
  jobs,
  jobType,
  socialAccounts,
  syncKey,
  users,
} from "@tikhub/db";
import {
  type auditActionSchema,
  ERROR_CODES,
  socialAccountStatusSchema,
  userRoleSchema,
} from "@tikhub/shared";
import {
  and,
  asc,
  eq,
  getTableColumns,
  ilike,
  isNull,
  lte,
  ne,
  or,
} from "drizzle-orm";
import { removeAccountData, requestRevocations } from "./account-cleanup";
import { writeAdminAudit } from "./admin/audit";
import { escapeLike, readSchedulingPolicy, webDb } from "./database";
import { assertCollection } from "./governance-collections";
import { ApiFailure } from "./http";
import { accountTraffic, missingTraffic } from "./platform-traffic";
import { lockUser, type Transaction } from "./quota";
import { serializeAccount } from "./serialization";

const state = socialAccountStatusSchema.enum;

const {
  accessTokenEncrypted: _access,
  refreshTokenEncrypted: _refresh,
  ...accountColumns
} = getTableColumns(socialAccounts);

async function listAccounts(
  owner: string,
  groupId?: string,
  siteWide = false,
  search?: string,
) {
  const term =
    siteWide && search?.trim() ? `%${escapeLike(search.trim())}%` : undefined;
  if (groupId && !siteWide)
    await assertCollection(webDb(), "groups", owner, groupId);
  return (
    await webDb()
      .select({
        account: accountColumns,
        owner: { id: users.id, name: users.name, email: users.email },
      })
      .from(socialAccounts)
      .innerJoin(users, eq(users.id, socialAccounts.userId))
      .where(
        and(
          siteWide ? undefined : eq(socialAccounts.userId, owner),
          term
            ? or(
                ...[
                  socialAccounts.platform,
                  socialAccounts.displayName,
                  socialAccounts.username,
                  socialAccounts.alias,
                  users.name,
                  users.email,
                ].map((column) => ilike(column, term)),
              )
            : undefined,
          groupId ? eq(socialAccounts.groupId, groupId) : undefined,
          ne(socialAccounts.status, state.disconnected),
        ),
      )
      .orderBy(asc(socialAccounts.createdAt), asc(socialAccounts.id))
  ).map(({ account: row, owner: resourceOwner }) => ({
    ...(siteWide && { owner: resourceOwner }),
    ...serializeAccount(row),
    grantedScopes: row.grantedScopes,
    tokenExpiresAt: row.tokenExpiresAt?.toISOString() ?? null,
  }));
}

export async function accountsWithTraffic(
  owner: string,
  groupId?: string,
  siteWide = false,
  search?: string,
) {
  const accounts = await listAccounts(owner, groupId, siteWide, search);
  const traffic = await accountTraffic(
    siteWide ? null : owner,
    accounts.map((a) => a.id),
  );
  return accounts.map((a) => ({
    ...a,
    traffic: traffic.get(a.id) ?? missingTraffic,
  }));
}

type Account = typeof socialAccounts.$inferSelect;
export function queueSync(
  tx: Transaction,
  account: Account,
  now: Date,
  cooldownHours: number,
) {
  if (
    account.paused ||
    account.status !== state.active ||
    (account.lastSyncedAt &&
      now.getTime() - account.lastSyncedAt.getTime() <
        cooldownHours * 3_600_000)
  )
    return [];
  return enqueue(tx, {
    type: jobType.sync_account,
    dedupeKey: syncKey(account.id),
    payload: { socialAccountId: account.id, userId: account.userId },
    runAt: now,
  });
}

export async function lockAccountOwner(
  tx: Transaction,
  actorId: string,
  id: string,
  action: Extract<
    (typeof auditActionSchema.options)[number],
    `${string}_account`
  >,
) {
  const actor = await lockUser(tx, actorId);
  if (actor.role !== userRoleSchema.enum.admin) return actorId;
  const [target] = await tx
    .select({ owner: socialAccounts.userId })
    .from(socialAccounts)
    .where(eq(socialAccounts.id, id));
  if (!target)
    throw new ApiFailure(
      ERROR_CODES.NOT_FOUND,
      "Platform account was not found",
    );
  if (target.owner !== actorId) await lockUser(tx, target.owner);
  await writeAdminAudit(tx, actorId, action, "social_account", id, {
    ownerId: target.owner,
  });
  return target.owner;
}
export async function syncAccount(actorId: string, id: string) {
  const { syncCooldownHours } = await readSchedulingPolicy();
  return webDb().transaction(async (tx) => {
    const owner = await lockAccountOwner(tx, actorId, id, "sync_account");
    const [account] = await tx
      .select()
      .from(socialAccounts)
      .where(and(eq(socialAccounts.id, id), eq(socialAccounts.userId, owner)));
    if (!account)
      throw new ApiFailure(
        ERROR_CODES.NOT_FOUND,
        "Platform account was not found",
      );
    if (account.paused || account.status !== state.active)
      throw new ApiFailure(
        ERROR_CODES.INVALID_STATE_TRANSITION,
        "Account needs authorization",
      );
    if (!(await queueSync(tx, account, new Date(), syncCooldownHours)).length) {
      throw new ApiFailure(
        ERROR_CODES.SYNC_COOLDOWN_ACTIVE,
        "Account sync cooldown is active",
      );
    }
    return serializeAccount(account);
  });
}

export function queueDueSync(
  owner: string,
  activeWindowDays: number,
  syncCooldownHours: number,
) {
  return webDb().transaction(async (tx) => {
    const user = await lockUser(tx, owner);
    const now = new Date();
    // A recent session lookup may have advanced last_active_at. Restrict on-demand
    // refresh to overdue accounts and let the job key arbitrate concurrent triggers.
    const cutoff = now.getTime() - activeWindowDays * 86_400_000;
    const inactive =
      !user.lastActiveAt || user.lastActiveAt.getTime() <= cutoff;
    const dueBefore = new Date(
      Math.min(
        now.getTime() - syncCooldownHours * 3_600_000,
        inactive ? now.getTime() : cutoff,
      ),
    );
    const accounts = await tx
      .select({ id: socialAccounts.id })
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.userId, owner),
          eq(socialAccounts.paused, false),
          eq(socialAccounts.status, state.active),
          or(
            isNull(socialAccounts.lastSyncedAt),
            lte(socialAccounts.lastSyncedAt, dueBefore),
          ),
        ),
      );
    if (accounts.length)
      await tx
        .insert(jobs)
        .values(
          accounts.map(({ id }) => ({
            id: randomUUID(),
            type: jobType.sync_account,
            dedupeKey: syncKey(id),
            payload: { socialAccountId: id, userId: owner },
            runAt: now,
          })),
        )
        .onConflictDoNothing();
  });
}

export async function unlinkAccount(actorId: string, id: string) {
  const ids = await webDb().transaction(async (tx) => {
    const owner = await lockAccountOwner(tx, actorId, id, "unlink_account");
    return removeAccountData(tx, owner, id);
  });
  return requestRevocations(ids);
}
