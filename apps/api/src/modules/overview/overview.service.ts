import { Injectable } from "@nestjs/common";
import {
  socialAccountViewsHourly as hourly,
  socialAccounts,
  users,
} from "@tikhub/db";
import {
  type OverviewData,
  type ProfileUser,
  socialAccountStatusSchema,
  userRoleSchema,
  userStatusSchema,
  utcHourStart,
} from "@tikhub/shared";
import { and, desc, eq, gte, lt, lte, ne } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";
import { aggregateTicker, type TickerSnapshot } from "./ticker.js";

const hourMs = 3_600_000;
const baselineHours = 2;

@Injectable()
export class OverviewService {
  constructor(private readonly database: DatabaseService) {}

  async getOverview(user: ProfileUser): Promise<OverviewData> {
    const db = this.database.getDb();
    const now = new Date();
    const currentHour = utcHourStart(now);
    const windowStart = new Date(currentHour.getTime() - 23 * hourMs);
    const rangeStart = new Date(windowStart.getTime() - baselineHours * hourMs);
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
        .select({ socialAccountId: hourly.socialAccountId })
        .from(socialAccounts)
        .innerJoin(users, eq(users.id, socialAccounts.userId))
        .leftJoin(
          hourly,
          and(
            eq(hourly.socialAccountId, socialAccounts.id),
            eq(hourly.hourStart, currentHour),
          ),
        )
        .where(accountScope),
    ]);
    const currentHourPending = expected.some(
      (row) => row.socialAccountId === null,
    );
    return aggregateTicker(
      [...recent, ...earlier] as TickerSnapshot[],
      now,
      currentHourPending,
    );
  }
}
