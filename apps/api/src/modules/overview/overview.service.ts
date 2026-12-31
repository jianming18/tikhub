import { Injectable } from "@nestjs/common";
import {
  socialAccountViewsHourly as hourly,
  socialAccounts,
  users,
} from "@tikhub/db";
import {
  type OverviewData,
  overviewDefaultZone,
  overviewWindow,
  type ProfileUser,
  socialAccountStatusSchema,
  userRoleSchema,
  userStatusSchema,
} from "@tikhub/shared";
import { and, desc, eq, gte, lt, lte, ne } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";
import { aggregateTicker, type TickerSnapshot } from "./ticker.js";

@Injectable()
export class OverviewService {
  constructor(private readonly database: DatabaseService) {}

  async getOverview(
    user: ProfileUser,
    zone = overviewDefaultZone,
  ): Promise<OverviewData> {
    const db = this.database.getDb();
    const now = new Date();
    const window = overviewWindow(now, zone);
    const currentHour = window.lastBoundary;
    const rangeStart = window.firstHour;
    const scope = and(
      ne(socialAccounts.status, socialAccountStatusSchema.enum.disconnected),
      user.role === userRoleSchema.enum.admin
        ? undefined
        : eq(socialAccounts.userId, user.id),
      lte(hourly.hourStart, currentHour),
    );
    const columns = {
      socialAccountId: hourly.socialAccountId,
      platform: socialAccounts.platform,
      hourStart: hourly.hourStart,
      views: hourly.views,
      collectedAt: hourly.collectedAt,
    };
    const accountScope = and(
      eq(socialAccounts.paused, false),
      eq(socialAccounts.status, socialAccountStatusSchema.enum.active),
      eq(users.status, userStatusSchema.enum.active),
      user.role === userRoleSchema.enum.admin
        ? undefined
        : eq(socialAccounts.userId, user.id),
    );
    const [recent, earlier, expected] = await Promise.all([
      db
        .select(columns)
        .from(hourly)
        .innerJoin(
          socialAccounts,
          eq(socialAccounts.id, hourly.socialAccountId),
        )
        .where(and(scope, gte(hourly.hourStart, rangeStart))),
      db
        .selectDistinctOn([hourly.socialAccountId], columns)
        .from(hourly)
        .innerJoin(
          socialAccounts,
          eq(socialAccounts.id, hourly.socialAccountId),
        )
        .where(and(scope, lt(hourly.hourStart, rangeStart)))
        .orderBy(hourly.socialAccountId, desc(hourly.hourStart)),
      db
        .select({ id: socialAccounts.id })
        .from(socialAccounts)
        .innerJoin(users, eq(users.id, socialAccounts.userId))
        .where(accountScope),
    ]);
    const collectedNow = new Set(
      recent
        .filter((row) => row.hourStart.getTime() === currentHour.getTime())
        .map((row) => row.socialAccountId),
    );
    const currentHourPending = expected.some(
      (row) => !collectedNow.has(row.id),
    );
    return aggregateTicker(
      [...recent, ...earlier] as TickerSnapshot[],
      now,
      currentHourPending,
      zone,
    );
  }
}
