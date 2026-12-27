import { Controller, Get, Param, Req, Res } from "@nestjs/common";
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from "express";
import { Public, RawResponse } from "../../common/decorators.js";
import { WebResponseAdapter } from "../../common/web-response.adapter.js";
import { TourService } from "./tour.service.js";

@Public()
@Controller("tour")
export class TourController {
  constructor(
    private readonly tour: TourService,
    private readonly adapter: WebResponseAdapter,
  ) {}

  @Get(":id")
  @RawResponse()
  async get(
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
