import { Injectable } from "@nestjs/common";
import {
  currentPolicyRecord,
  hashPassword,
  needsPolicyConsent,
  verifyPassword,
} from "@tikhub/auth";
import {
  accountUsage,
  authAccounts,
  lockUser,
  publishUsage,
  type Reader,
  storageNodes,
  storageUsage,
  users,
  userTier,
} from "@tikhub/db";
import {
  ApiFailure,
  ERROR_CODES,
  type PasswordChange,
  type ProfileUpdate,
  profileSchema,
  storageSummary,
  userRoleSchema,
  utcDay,
} from "@tikhub/shared";
import { and, eq } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";
import { AccountCleanupService } from "../accounts/account-cleanup.service.js";
import { DeviceSessionsService } from "../auth/device-sessions.service.js";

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

@Injectable()
export class SettingsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly cleanup: AccountCleanupService,
    private readonly sessions: DeviceSessionsService,
  ) {}

  async getProfile(owner: string) {
    const db = this.database.getDb();
    const [user] = await db
      .select(profileColumns)
      .from(users)
      .where(eq(users.id, owner));
    if (!user)
      throw new ApiFailure(ERROR_CODES.UNAUTHORIZED, "A session is required");
    return profile(db, user, "pool");
  }

  updateProfile(owner: string, input: ProfileUpdate) {
    return this.database.getDb().transaction(async (tx) => {
      await lockUser(tx, owner);
      const [user] = await tx
        .update(users)
        .set({ name: input.name, updatedAt: new Date() })
        .where(eq(users.id, owner))
        .returning(profileColumns);
      return profile(tx, user, "transaction");
    });
  }

  changePassword(owner: string, input: PasswordChange) {
    return this.database.getDb().transaction(async (tx) => {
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

  async deleteUser(owner: string, email: string) {
    const removed = await this.database.getDb().transaction(async (tx) => {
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
      const revocations = await this.cleanup.removeAccountData(tx, owner);
      const revoked = await this.sessions.revokeSessions(tx, owner);
      await tx.delete(users).where(eq(users.id, owner));
      return { revoked, revocations };
    });
    await Promise.all([
      this.cleanup.requestRevocations(removed.revocations),
      this.sessions.clearSessionCache(owner, removed.revoked),
    ]);
    return null;
  }

  async acceptPolicies(owner: string) {
    await this.database.getDb().transaction(async (tx) => {
      const user = await lockUser(tx, owner);
      if (user.role !== userRoleSchema.enum.user)
        throw new ApiFailure(ERROR_CODES.FORBIDDEN, "Member account required");
      if (needsPolicyConsent(user))
        await tx
          .update(users)
          .set(currentPolicyRecord())
          .where(eq(users.id, owner));
    });
    return null;
  }
}
