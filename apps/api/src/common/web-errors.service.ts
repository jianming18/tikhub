import { Injectable } from "@nestjs/common";
import { recordWebError, webErrorView } from "@tikhub/db";
import { clientErrorSchema, type ErrorCode } from "@tikhub/shared";
import type { z } from "zod";
import { LoggerService } from "./logger.service.js";

type ClientErrorReport = z.infer<typeof clientErrorSchema>;

@Injectable()
export class WebErrorsService {
  constructor(private readonly logger: LoggerService) {}

  async recordApiError(code: ErrorCode, status: number) {
    try {
      await recordWebError({ page: "api", code, status });
    } catch {
      this.logger.error({}, "Web log unavailable");
    }
  }

  async recordClientError(report: ClientErrorReport) {
    await recordWebError(report);
  }

  async recordBulkDeleteError(code: ErrorCode, status: number) {
    try {
      await recordWebError({
        page: "api",
        operation: "bulk-delete",
        code,
        status,
      });
    } catch {
      this.logger.error({}, "Web log unavailable");
    }
  }

  async recordInvalidSettings(code: ErrorCode, status: number) {
    try {
      await recordWebError({
        page: "api",
        operation: "invalid-settings",
        code,
        status,
      });
    } catch {
      this.logger.error({}, "Web log unavailable");
    }
  }

  webErrorView = webErrorView;
}
