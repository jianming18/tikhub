import {
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import {
  type ProfileUser,
  publishCalendarQuerySchema,
  publishCalendarRescheduleSchema,
  publishEditSchema,
  publishExportQuerySchema,
  publishQuerySchema,
  publishRetrySchema,
  publishSubmitSchema,
  userRoleSchema,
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
  RequireUser,
} from "../../common/decorators.js";
import { parseBody, queryInput } from "../../common/request.js";
import { WebResponseAdapter } from "../../common/web-response.adapter.js";
import { PublishBatchesService } from "./publish-batches.service.js";
import { PublishCalendarService } from "./publish-calendar.service.js";
import { PublishSubmitService } from "./publish-submit.service.js";
import { PublishingService } from "./publishing.service.js";
import { ReportsService } from "./reports.service.js";

const patchSchema = z.union([
  publishCalendarRescheduleSchema,
  publishEditSchema,
]);

@Controller("publish")
export class PublishController {
  constructor(
    private readonly publishing: PublishingService,
    private readonly submitService: PublishSubmitService,
    private readonly calendarService: PublishCalendarService,
    private readonly batches: PublishBatchesService,
    private readonly reports: ReportsService,
    private readonly adapter: WebResponseAdapter,
  ) {}

  @Get()
  @RequireUser()
  list(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    return this.publishing.listPublications(
      user.id,
      queryInput(req, publishQuerySchema),
    );
  }

  @Post()
  @RequireUser()
  @HttpCode(200)
  async submit(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    const input = await parseBody(req, publishSubmitSchema);
    return this.submitService.publish(user.id, input);
  }

  @Get("calendar")
  @RequireUser()
  calendar(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    return this.calendarService.listPublishCalendar(
      user.id,
      queryInput(req, publishCalendarQuerySchema),
    );
  }

  @Get("export")
  @AdminIfScopeAll()
  @RawResponse()
  async export(
    @CurrentUser() user: ProfileUser,
    @Req() req: ExpressRequest,
    @Res() res: ExpressResponse,
  ) {
    const query = queryInput(req, publishExportQuerySchema);
    const response = await this.reports.exportPublish(
      user.id,
      query,
      user.role === userRoleSchema.enum.admin,
    );
    this.adapter.sendWebResponse(res, response);
  }

  @Get(":id")
  @RequireUser()
  get(@CurrentUser() user: ProfileUser, @Param("id") id: string) {
    return this.publishing.getPublication(user.id, id);
  }

  @Patch(":id")
  @RequireUser()
  async update(
    @CurrentUser() user: ProfileUser,
    @Param("id") id: string,
    @Req() req: ExpressRequest,
  ) {
    const input = await parseBody(req, patchSchema);
    return "expectedVersion" in input
      ? this.calendarService.reschedulePublication(user.id, id, input)
      : this.publishing.changePublication(user.id, id, input);
  }

  @Post(":id/cancel")
  @RequireUser()
  @HttpCode(200)
  cancel(@CurrentUser() user: ProfileUser, @Param("id") id: string) {
    return this.publishing.changePublication(user.id, id);
  }

  @Post(":id/retry")
  @RequireUser()
  @HttpCode(200)
  async retry(
    @CurrentUser() user: ProfileUser,
    @Param("id") id: string,
    @Req() req: ExpressRequest,
  ) {
    const input = await parseBody(req, publishRetrySchema);
    return this.batches.retryTarget(user.id, id, input);
  }
}
