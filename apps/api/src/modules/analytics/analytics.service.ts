import { Injectable } from "@nestjs/common";
import type {
  insightDatesSchema,
  trendQuerySchema,
  videoQuerySchema,
  weeklyQuerySchema,
} from "@tikhub/shared";
import type { z } from "zod";
import { DatabaseService } from "../../common/database.service.js";
import { CacheService } from "./cache.service.js";
import { getAnalyticsAccounts, insightAccounts } from "./scope.js";
import { getTrends } from "./trends.js";
import { getVideo, getVideos, listVideoSummaries } from "./videos.js";
import { getWeeklyReport, readWeeklyReport } from "./weekly.js";

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly cache: CacheService,
  ) {}

  getAnalyticsAccounts() {
    return getAnalyticsAccounts(this.database.getDb());
  }

  getTrends(owner: string, query: z.output<typeof trendQuerySchema>) {
    return getTrends(this.cache, this.database.getDb(), owner, query);
  }

  getVideos(owner: string, query: z.output<typeof videoQuerySchema>) {
    return getVideos(this.cache, this.database.getDb(), owner, query);
  }

  getVideo(
    owner: string,
    socialAccountId: string,
    platformVideoId: string,
    query: z.output<typeof insightDatesSchema>,
  ) {
    return getVideo(
      this.database.getDb(),
      owner,
      socialAccountId,
      platformVideoId,
      query,
    );
  }

  getWeeklyReport(owner: string, query: z.output<typeof weeklyQuerySchema>) {
    return getWeeklyReport(this.database.getDb(), owner, query);
  }

  readWeeklyReport(
    owner: string | null,
    from: string,
    accounts: Awaited<ReturnType<typeof insightAccounts>>,
  ) {
    return readWeeklyReport(this.database.getDb(), owner, from, accounts);
  }

  insightAccounts(owner: string, query: Parameters<typeof insightAccounts>[2]) {
    return insightAccounts(this.database.getDb(), owner, query);
  }

  listVideoSummaries(
    owner: string,
    accounts: Awaited<ReturnType<typeof insightAccounts>>,
    query: Parameters<typeof listVideoSummaries>[3],
    checkSize: (size: number) => void,
    maxRows: number,
  ) {
    return listVideoSummaries(
      this.database.getDb(),
      owner,
      accounts,
      query,
      checkSize,
      maxRows,
    );
  }
}
