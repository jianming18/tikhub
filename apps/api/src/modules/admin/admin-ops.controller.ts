import { Controller, Get, Param, Put, Req, Res } from "@nestjs/common";
import {
  adminAlertTypeSchema,
  adminLogsExportQuerySchema,
  adminLogsQuerySchema,
  alertInputSchema,
  jobsQuerySchema,
  type ProfileUser,
  storageMetricsQuerySchema,
} from "@tikhub/shared";
import { parseInput } from "@tikhub/shared/server";
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from "express";
import {
  CurrentUser,
  RawResponse,
  RequireAdmin,
} from "../../common/decorators.js";
import { parseBody, queryInput } from "../../common/request.js";
import { WebResponseAdapter } from "../../common/web-response.adapter.js";
import { AdminLogsService } from "./admin-logs.service.js";
import { AdminMetricsService } from "./admin-metrics.service.js";
import { AdminOpsService } from "./admin-ops.service.js";
import { AdminAlertsService } from "./alerts.service.js";

@Controller("admin")
@RequireAdmin()
export class AdminOpsController {
  constructor(
    private readonly alerts: AdminAlertsService,
    private readonly ops: AdminOpsService,
    private readonly logs: AdminLogsService,
    private readonly metrics: AdminMetricsService,
    private readonly adapter: WebResponseAdapter,
  ) {}

  @Get("ops/alerts/subscriptions")
  listAlertSubscriptions(@CurrentUser() admin: ProfileUser) {
    return this.alerts.listAlertSubscriptions(admin.id);
  }

  @Put("ops/alerts/subscriptions/:alertType")
  async saveAlertSubscription(
    @CurrentUser() admin: ProfileUser,
    @Param("alertType") alertType: string,
    @Req() req: ExpressRequest,
  ) {
    const type = parseInput(adminAlertTypeSchema, alertType);
    return this.alerts.saveAlertSubscription(
      admin.id,
      type,
      await parseBody(req, alertInputSchema),
    );
  }

  @Get("ops/jobs")
  jobs(@Req() req: ExpressRequest) {
    return this.ops.listJobs(queryInput(req, jobsQuerySchema));
  }

  @Get("ops/logs")
  logsList(@CurrentUser() admin: ProfileUser, @Req() req: ExpressRequest) {
    return this.logs.listAdminLogs(
      admin.id,
      queryInput(req, adminLogsQuerySchema),
    );
  }

  @Get("ops/logs/export")
  @RawResponse()
  async logsExport(
    @CurrentUser() admin: ProfileUser,
    @Req() req: ExpressRequest,
    @Res() res: ExpressResponse,
  ) {
    const query = queryInput(req, adminLogsExportQuerySchema);
    const response = await this.logs.exportLogs(admin.id, query);
    this.adapter.sendWebResponse(res, response);
  }

  @Get("ops/metrics/platforms")
  platformMetrics() {
    return this.metrics.cachedPlatformMetrics();
  }

  @Get("ops/metrics/storage")
  storageMetrics(@Req() req: ExpressRequest) {
    return this.metrics.storageMetrics(
      queryInput(req, storageMetricsQuerySchema),
    );
  }
}
