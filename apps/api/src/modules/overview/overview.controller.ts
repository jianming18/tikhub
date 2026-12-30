import { Controller, Get, Req } from "@nestjs/common";
import type { ProfileUser } from "@tikhub/shared";
import type { Request as ExpressRequest } from "express";
import { z } from "zod";
import { AdminIfScopeAll, CurrentUser } from "../../common/decorators.js";
import { queryInput } from "../../common/request.js";
import { OverviewService } from "./overview.service.js";

const emptyQuerySchema = z.object({});

@Controller("overview")
export class OverviewController {
  constructor(private readonly overview: OverviewService) {}

  @Get()
  @AdminIfScopeAll()
  getOverview(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    queryInput(req, emptyQuerySchema);
    return this.overview.getOverview(user);
  }
}
