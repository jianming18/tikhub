import { Injectable } from "@nestjs/common";
import { requestRevocations } from "@tikhub/accounts";
import {
  lockAccountOwner,
  removeAccountData,
  type Transaction,
} from "@tikhub/db";
import { DatabaseService } from "../../common/database.service.js";
import { LoggerService } from "../../common/logger.service.js";
import { PlatformGateService } from "../../common/platform-gate.service.js";
import { getApiEnv } from "../../config/env.js";

@Injectable()
export class AccountCleanupService {
  constructor(
    private readonly database: DatabaseService,
    private readonly platformGate: PlatformGateService,
    private readonly logger: LoggerService,
  ) {}

  removeAccountData(tx: Transaction, owner: string, accountId?: string) {
    return removeAccountData(tx, owner, accountId);
  }

  requestRevocations(ids: string[]) {
    return requestRevocations(this.database.getDb(), ids, {
      master: getApiEnv().ENCRYPTION_MASTER_KEY,
      gate: (platform) => this.platformGate.forPlatform(platform),
      logger: { warn: (message) => this.logger.warn({}, message) },
    });
  }

  async unlinkAccount(actorId: string, id: string) {
    const ids = await this.database.getDb().transaction(async (tx) => {
      const owner = await lockAccountOwner(tx, actorId, id, "unlink_account");
      return this.removeAccountData(tx, owner, id);
    });
    return this.requestRevocations(ids);
  }
}
