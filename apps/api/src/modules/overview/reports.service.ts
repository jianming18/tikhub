import { Injectable } from "@nestjs/common";
import {
  ApiFailure,
  ERROR_CODES,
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
import { InsightsService } from "./insights.service.js";

@Injectable()
export class ReportsService {
  constructor(
    private readonly insights: InsightsService,
    private readonly rateLimit: RateLimitService,
  ) {}

  private async consumeBudget(owner: string) {
    const retryAfter = await this.rateLimit.consumeExportBudget(owner);
    if (retryAfter)
      throw new ApiFailure(
        ERROR_CODES.RATE_LIMITED,
        "Too many report exports",
        undefined,
        { "Retry-After": String(retryAfter) },
      );
  }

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
    await this.consumeBudget(owner);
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
    await this.consumeBudget(owner);
    return csvResponse(await load());
  }
}
