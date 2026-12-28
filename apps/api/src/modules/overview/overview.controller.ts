import { Controller, Get, Param, Req, Res } from "@nestjs/common";
import {
  insightDatesSchema,
  type ProfileUser,
  trendQuerySchema,
  videoExportQuerySchema,
  videoQuerySchema,
  weeklyExportQuerySchema,
  weeklyQuerySchema,
} from "@tikhub/shared";
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from "express";
import { z } from "zod";
import {
  AdminIfScopeAll,
  CurrentUser,
  RawResponse,
  RequireAdmin,
} from "../../common/decorators.js";
import { queryInput } from "../../common/request.js";
import { WebResponseAdapter } from "../../common/web-response.adapter.js";
import { InsightsService } from "./insights.service.js";
import { OverviewService } from "./overview.service.js";
import { ReportsService } from "./reports.service.js";

const emptyQuerySchema = z.object({});

@Controller("overview")
export class OverviewController {
  constructor(
    private readonly overview: OverviewService,
    private readonly insights: InsightsService,
    private readonly reports: ReportsService,
    private readonly adapter: WebResponseAdapter,
  ) {}

  @Get()
  @AdminIfScopeAll()
  getOverview(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    queryInput(req, emptyQuerySchema);
    return this.overview.getOverview(user);
  }

  @Get("accounts")
  @RequireAdmin()
  accounts(@Req() req: ExpressRequest) {
    queryInput(req, emptyQuerySchema);
    return this.insights.getAnalyticsAccounts();
  }

  @Get("trends")
  @AdminIfScopeAll()
  trends(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    return this.insights.getTrends(user.id, queryInput(req, trendQuerySchema));
  }

  @Get("videos")
  @AdminIfScopeAll()
  videos(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    return this.insights.getVideos(user.id, queryInput(req, videoQuerySchema));
  }

  @Get("videos/export")
  @AdminIfScopeAll()
  @RawResponse()
  async exportVideos(
    @CurrentUser() user: ProfileUser,
    @Req() req: ExpressRequest,
    @Res() res: ExpressResponse,
  ) {
    const query = queryInput(req, videoExportQuerySchema);
    const response = await this.reports.exportVideos(user.id, query);
    this.adapter.sendWebResponse(res, response);
  }

  @Get("weekly-report")
  @AdminIfScopeAll()
  weeklyReport(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    return this.insights.getWeeklyReport(
      user.id,
      queryInput(req, weeklyQuerySchema),
    );
  }

  @Get("weekly-report/export")
  @AdminIfScopeAll()
  @RawResponse()
  async exportWeekly(
    @CurrentUser() user: ProfileUser,
    @Req() req: ExpressRequest,
    @Res() res: ExpressResponse,
  ) {
    const query = queryInput(req, weeklyExportQuerySchema);
    const response = await this.reports.exportWeekly(user.id, query);
    this.adapter.sendWebResponse(res, response);
  }

  @Get("videos/:socialAccountId/:platformVideoId")
  @AdminIfScopeAll()
  video(
    @CurrentUser() user: ProfileUser,
    @Param("socialAccountId") socialAccountId: string,
    @Param("platformVideoId") platformVideoId: string,
    @Req() req: ExpressRequest,
  ) {
    return this.insights.getVideo(
      user.id,
      socialAccountId,
      platformVideoId,
      queryInput(req, insightDatesSchema),
    );
  }
}
