import { Injectable } from "@nestjs/common";
import { publishRecords, serializePublication } from "@tikhub/db";
import {
  ApiFailure,
  ERROR_CODES,
  type publishExportQuerySchema,
} from "@tikhub/shared";
import {
  assertExportSize,
  csvResponse,
  exportMaxRows,
  publishCsv,
} from "@tikhub/shared/server";
import { desc } from "drizzle-orm";
import type { z } from "zod";
import { DatabaseService } from "../../common/database.service.js";
import { RateLimitService } from "../../common/rate-limit.service.js";
import { PublishingService } from "./publishing.service.js";

type ExportQuery = z.infer<typeof publishExportQuerySchema>;

@Injectable()
export class ReportsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly publishing: PublishingService,
    private readonly rateLimit: RateLimitService,
  ) {}

  async exportPublish(owner: string, query: ExportQuery) {
    const filters = await this.publishing.publicationFilters(
      owner,
      query,
      "history",
    );
    const load = async () => {
      const rows = await this.database
        .getDb()
        .select()
        .from(publishRecords)
        .where(filters)
        .orderBy(desc(publishRecords.createdAt), desc(publishRecords.id))
        .limit(exportMaxRows + 1);
      assertExportSize(rows.length);
      return publishCsv(rows.map(serializePublication));
    };
    const retryAfter = await this.rateLimit.consumeExportBudget(owner);
    if (retryAfter)
      throw new ApiFailure(
        ERROR_CODES.RATE_LIMITED,
        "Too many report exports",
        undefined,
        { "Retry-After": String(retryAfter) },
      );
    return csvResponse(await load());
  }
}
