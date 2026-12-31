import { Controller, Get, Req } from "@nestjs/common";
import { overviewQuerySchema, type ProfileUser } from "@tikhub/shared";
import type { Request as ExpressRequest } from "express";
import { AdminIfScopeAll, CurrentUser } from "../../common/decorators.js";
import { queryInput } from "../../common/request.js";
import { OverviewService } from "./overview.service.js";

@Controller("overview")
export class OverviewController {
  constructor(private readonly overview: OverviewService) {}

  @Get()
  @AdminIfScopeAll()
  getOverview(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    const { zone } = queryInput(req, overviewQuerySchema);
    return this.overview.getOverview(user, zone);
  }
}
