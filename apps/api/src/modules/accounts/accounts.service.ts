import { Injectable } from "@nestjs/common";
import { creatorFor } from "@tikhub/accounts";
import {
  assertCollection,
  escapeLike,
  GovernanceCollectionsService,
  lockAccountOwner,
  missingTraffic,
  queueSync,
  readSchedulingPolicy,
  resourceOwner,
  serializeAccount,
  socialAccounts,
  users,
} from "@tikhub/db";
import {
  ApiFailure,
  ERROR_CODES,
  socialAccountStatusSchema,
} from "@tikhub/shared";
import { and, asc, eq, getTableColumns, ilike, ne, or } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";
import { PlatformGateService } from "../../common/platform-gate.service.js";
import { getApiEnv } from "../../config/env.js";
import { SessionService } from "../auth/session.service.js";
import { AccountCleanupService } from "./account-cleanup.service.js";
import { PlatformTrafficService } from "./platform-traffic.service.js";

const state = socialAccountStatusSchema.enum;

const {
  accessTokenEncrypted: _access,
  refreshTokenEncrypted: _refresh,
  ...accountColumns
} = getTableColumns(socialAccounts);

@Injectable()
export class AccountsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly cleanup: AccountCleanupService,
    private readonly traffic: PlatformTrafficService,
    private readonly collections: GovernanceCollectionsService,
    private readonly platformGate: PlatformGateService,
    private readonly sessions: SessionService,
  ) {}

  private async listAccounts(
    owner: string,
    groupId?: string,
    siteWide = false,
    search?: string,
  ) {
    const db = this.database.getDb();
    const term =
      siteWide && search?.trim() ? `%${escapeLike(search.trim())}%` : undefined;
    if (groupId && !siteWide)
      await assertCollection(db, "groups", owner, groupId);
    return (
      await db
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

  async accountsWithTraffic(
    owner: string,
    groupId?: string,
    siteWide = false,
    search?: string,
  ) {
    const accounts = await this.listAccounts(owner, groupId, siteWide, search);
    const traffic = await this.traffic.accountTraffic(
      siteWide ? null : owner,
      accounts.map((a) => a.id),
    );
    return accounts.map((a) => ({
      ...a,
      traffic: traffic.get(a.id) ?? missingTraffic,
    }));
  }

  listGroups(owner: string, page: { page: number; pageSize: number }) {
    return this.collections.list("groups", owner, page);
  }

  createGroup(owner: string, name: string) {
    return this.collections.write("groups", owner, name);
  }

  getGroup(owner: string, id: string) {
    return this.collections.get("groups", owner, id);
  }

  updateGroup(owner: string, id: string, name: string) {
    return this.collections.write("groups", owner, name, id);
  }

  deleteGroup(owner: string, id: string) {
    return this.collections.delete("groups", owner, id);
  }

  async sync(actorId: string, id: string) {
    const db = this.database.getDb();
    const { syncCooldownHours } = await readSchedulingPolicy(db);
    return db.transaction(async (tx) => {
      const owner = await lockAccountOwner(tx, actorId, id, "sync_account");
      const [account] = await tx
        .select()
        .from(socialAccounts)
        .where(
          and(eq(socialAccounts.id, id), eq(socialAccounts.userId, owner)),
        );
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
      if (
        !(await queueSync(tx, account, new Date(), syncCooldownHours)).length
      ) {
        throw new ApiFailure(
          ERROR_CODES.SYNC_COOLDOWN_ACTIVE,
          "Account sync cooldown is active",
        );
      }
      return serializeAccount(account);
    });
  }

  unlink(actorId: string, id: string) {
    return this.cleanup.unlinkAccount(actorId, id);
  }

  async creatorInfo(actorId: string, id: string) {
    const db = this.database.getDb();
    const owner = await resourceOwner(actorId, socialAccounts, id, db);
    return creatorFor(db, owner, id, {
      master: getApiEnv().ENCRYPTION_MASTER_KEY,
      gate: (platform) => this.platformGate.forPlatform(platform),
      siteOrigin: () => this.sessions.siteOrigin(),
    });
  }
}
