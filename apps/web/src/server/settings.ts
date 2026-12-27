import { requestRevocations } from "@tikhub/accounts";
import {
  authAccounts,
  removeAccountData,
  storageNodes,
  users,
} from "@tikhub/db";
import {
  ERROR_CODES,
  type PasswordChange,
  type ProfileUpdate,
  profileSchema,
  userRoleSchema,
  utcDay,
} from "@tikhub/shared";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import { storageSummary } from "../lib/storage-summary";
import { webDb } from "./database";
import { clearSessionCache, revokeSessions } from "./device-sessions";
import { getWebEnv } from "./env";
import { ApiFailure } from "./http";
import { webLogger } from "./log";
import { webPlatformGate } from "./platform-gate";
import {
  accountUsage,
  lockUser,
  publishUsage,
  type Reader,
  storageUsage,
  userTier,
} from "./quota";

const profileColumns = {
  id: users.id,
  email: users.email,
  name: users.name,
  role: users.role,
  status: users.status,
  tierId: users.tierId,
};

async function profile(
  db: Reader,
  user: Pick<typeof users.$inferSelect, keyof typeof profileColumns>,
  source: "pool" | "transaction",
) {
  const date = utcDay();
  const tierQuery = async () =>
    user.tierId === null ? null : await userTier(db, user.tierId);
  const accountsQuery = () => accountUsage(db, user.id);
  const publishesQuery = () => publishUsage(db, user.id, date);
  const storageQuery = () => storageUsage(db, user.id);
  // 事务固定占用一个 pg 客户端，须等上一条查询结束后再发下一条。
  const [tier, connectedAccounts, dailyPublishes, storage] =
    source === "transaction"
      ? ([
          await tierQuery(),
          await accountsQuery(),
          await publishesQuery(),
          await storageQuery(),
        ] as const)
      : await Promise.all([
          tierQuery(),
          accountsQuery(),
          publishesQuery(),
          storageQuery(),
        ]);
  const buckets =
    user.role === userRoleSchema.enum.admin
      ? await db
          .select({
            capacityLimitBytes: storageNodes.capacityLimitBytes,
            usedBytes: storageNodes.usedBytes,
            objectBytes: storageNodes.objectBytes,
          })
          .from(storageNodes)
      : null;
  return profileSchema.parse({
    ...(buckets && { storageSummary: storageSummary(buckets) }),
    user,
    quotaTier: tier && {
      ...tier,
      maxStorageBytes: Number(tier.maxStorageBytes),
      maxFileSizeBytes: Number(tier.maxFileSizeBytes),
    },
    usage: {
      connectedAccounts,
      dailyPublishes,
      storageBytes: Number(storage.total),
      largestFileBytes: Number(storage.largest),
    },
  });
}

export async function getProfile(owner: string) {
  const db = webDb();
  const [user] = await db
    .select(profileColumns)
    .from(users)
    .where(eq(users.id, owner));
  if (!user)
    throw new ApiFailure(ERROR_CODES.UNAUTHORIZED, "A session is required");
  return profile(db, user, "pool");
}

export function updateProfile(owner: string, input: ProfileUpdate) {
  return webDb().transaction(async (tx) => {
    await lockUser(tx, owner);
    const [user] = await tx
      .update(users)
      .set({ name: input.name, updatedAt: new Date() })
      .where(eq(users.id, owner))
      .returning(profileColumns);
    return profile(tx, user, "transaction");
  });
}

export function changePassword(owner: string, input: PasswordChange) {
  return webDb().transaction(async (tx) => {
    await lockUser(tx, owner);
    const [account] = await tx
      .select()
      .from(authAccounts)
      .where(
        and(
          eq(authAccounts.userId, owner),
          eq(authAccounts.providerId, "credential"),
        ),
      )
      .for("update");
    if (
      !account?.password ||
      !(await verifyPassword({
        hash: account.password,
        password: input.currentPassword,
      }))
    ) {
      throw new ApiFailure(
        ERROR_CODES.INVALID_PASSWORD,
        "Current password is incorrect",
      );
    }
    await tx
      .update(authAccounts)
      .set({
        password: await hashPassword(input.newPassword),
        updatedAt: new Date(),
      })
      .where(eq(authAccounts.id, account.id));
    return null;
  });
}

export async function deleteUser(owner: string, email: string) {
  const removed = await webDb().transaction(async (tx) => {
    const user = await lockUser(tx, owner);
    if (user.role === userRoleSchema.enum.admin)
      throw new ApiFailure(
        ERROR_CODES.CANNOT_MODIFY_ADMIN,
        "Administrator cannot be deleted",
      );
    if (user.email !== email)
      throw new ApiFailure(
        ERROR_CODES.VALIDATION_ERROR,
        "Confirmation email is incorrect",
      );
    const revocations = await removeAccountData(tx, owner);
    const revoked = await revokeSessions(tx, owner);
    await tx.delete(users).where(eq(users.id, owner));
    return { revoked, revocations };
  });
  await Promise.all([
    requestRevocations(webDb(), removed.revocations, {
      master: getWebEnv().ENCRYPTION_MASTER_KEY,
      gate: webPlatformGate,
      logger: webLogger,
    }),
    clearSessionCache(owner, removed.revoked),
  ]);
  return null;
}
