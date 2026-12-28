import { Injectable } from "@nestjs/common";
import { queueDueSync, readSchedulingPolicy, socialAccounts } from "@tikhub/db";
import {
  type OverviewData,
  type ProfileUser,
  userRoleSchema,
} from "@tikhub/shared";
import { eq } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";
import { getApiEnv } from "../../config/env.js";
import { SessionService } from "../auth/session.service.js";
import { platformServices } from "./dashboard.js";

@Injectable()
export class OverviewService {
  constructor(
    private readonly database: DatabaseService,
    private readonly sessions: SessionService,
  ) {}

  private async scheduleSync(owner: string) {
    const db = this.database.getDb();
    const policy = await readSchedulingPolicy(db);
    await queueDueSync(
      owner,
      policy.activeWindowDays,
      policy.syncCooldownHours,
      db,
    );
  }

  async getOverview(user: ProfileUser): Promise<OverviewData> {
    const db = this.database.getDb();
    const { platform, status, paused, userId } = socialAccounts;
    const [accounts] = await Promise.all([
      db
        .select({ platform, status, paused })
        .from(socialAccounts)
        .where(
          user.role === userRoleSchema.enum.admin
            ? undefined
            : eq(userId, user.id),
        ),
      this.scheduleSync(user.id),
    ]);
    return {
      dashboard: {
        services: await platformServices(
          {
            db,
            master: getApiEnv().ENCRYPTION_MASTER_KEY,
            siteOrigin: () => this.sessions.siteOrigin(),
          },
          accounts,
        ),
      },
    };
  }
}
