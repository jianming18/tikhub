import { Injectable } from "@nestjs/common";
import {
  type videoExportQuerySchema,
  type weeklyExportQuerySchema,
  weeklyResultSchema,
} from "@tikhub/shared";
import {
  assertExportSize,
  csvResponse,
  exportMaxRows,
  videosCsv,
  weeklyCsv,
} from "@tikhub/shared/server";
import type { z } from "zod";
import { RateLimitService } from "../../common/rate-limit.service.js";
import { AnalyticsService } from "./analytics.service.js";

@Injectable()
export class ReportsService {
  constructor(
    private readonly insights: AnalyticsService,
    private readonly rateLimit: RateLimitService,
  ) {}

  async exportVideos(
    owner: string,
    query: z.output<typeof videoExportQuerySchema>,
  ) {
    const accounts = await this.insights.insightAccounts(owner, query);
    const load = async () =>
      videosCsv(
        await this.insights.listVideoSummaries(
          owner,
          accounts,
          query,
          assertExportSize,
          exportMaxRows,
        ),
      );
    await this.rateLimit.assertExportBudget(owner);
    return csvResponse(await load());
  }

  async exportWeekly(
    owner: string,
    query: z.output<typeof weeklyExportQuerySchema>,
  ) {
    const accounts = await this.insights.insightAccounts(owner, query);
    const load = async () => {
      assertExportSize(accounts.length);
      return weeklyCsv(
        weeklyResultSchema.parse(
          await this.insights.readWeeklyReport(
            query.scope === "all" ? null : owner,
            query.weekStart,
            accounts,
          ),
        ),
      );
    };
    await this.rateLimit.assertExportBudget(owner);
    return csvResponse(await load());
  }
}
