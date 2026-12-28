import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  Res,
} from "@nestjs/common";
import { type ProfileUser, tourSchema, tourUploadSchema } from "@tikhub/shared";
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from "express";
import {
  CurrentUser,
  RawResponse,
  RequireAdmin,
} from "../../common/decorators.js";
import { parseBody } from "../../common/request.js";
import { WebResponseAdapter } from "../../common/web-response.adapter.js";
import { AdminTourService } from "./admin-tour.service.js";

@Controller("admin")
@RequireAdmin()
export class AdminTourController {
  constructor(
    private readonly tour: AdminTourService,
    private readonly adapter: WebResponseAdapter,
  ) {}

  @Get("tour")
  get() {
    return this.tour.getTour();
  }

  @Post("tour")
  @HttpCode(200)
  async reserve(@Req() req: ExpressRequest) {
    return this.tour.reserveTourFile(await parseBody(req, tourUploadSchema));
  }

  @Put("tour")
  async save(@CurrentUser() admin: ProfileUser, @Req() req: ExpressRequest) {
    return this.tour.saveTour(await parseBody(req, tourSchema), admin.id);
  }

  @Get("tour/:id")
  @RawResponse()
  async preview(
    @Req() req: ExpressRequest,
    @Res() res: ExpressResponse,
    @Param("id") id: string,
  ) {
    const response = await this.tour.deliver(
      this.adapter.toWebRequest(req),
      id,
    );
    this.adapter.sendWebResponse(res, response);
  }
}
