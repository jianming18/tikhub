import { Injectable } from "@nestjs/common";
import { recordWebError, webErrorView } from "@tikhub/db";
import { clientErrorSchema, type ErrorCode } from "@tikhub/shared";
import type { z } from "zod";
import { LoggerService } from "./logger.service.js";

type ClientErrorReport = z.infer<typeof clientErrorSchema>;

@Injectable()
export class WebErrorsService {
  constructor(private readonly logger: LoggerService) {}

  private async record(entry: Parameters<typeof recordWebError>[0]) {
    try {
      await recordWebError(entry);
    } catch (err) {
      this.logger.error({ err }, "Web log unavailable");
    }
  }

  recordApiError(code: ErrorCode, status: number) {
    return this.record({ page: "api", code, status });
  }

  async recordClientError(report: ClientErrorReport) {
    await recordWebError(report);
  }

  recordBulkDeleteError(code: ErrorCode, status: number) {
    return this.record({
      page: "api",
      operation: "bulk-delete",
      code,
      status,
    });
  }

  recordInvalidSettings(code: ErrorCode, status: number) {
    return this.record({
      page: "api",
      operation: "invalid-settings",
      code,
      status,
    });
  }

  webErrorView = webErrorView;
}
