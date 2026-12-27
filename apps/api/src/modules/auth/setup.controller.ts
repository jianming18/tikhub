import { Controller, Get, Post, Req, Res } from "@nestjs/common";
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from "express";
import { Public, RawResponse } from "../../common/decorators.js";
import { WebResponseAdapter } from "../../common/web-response.adapter.js";
import { SetupService } from "./setup.service.js";

@Public()
@Controller("setup")
export class SetupController {
  constructor(
    private readonly setup: SetupService,
    private readonly adapter: WebResponseAdapter,
  ) {}

  @Get("status")
  status() {
    return this.setup.status();
  }

  @Get("preflight")
  @RawResponse()
  async preflight(@Req() req: ExpressRequest, @Res() res: ExpressResponse) {
    const response = await this.setup.preflight(this.adapter.toWebRequest(req));
    this.adapter.sendWebResponse(res, response);
  }

  @Post("admin")
  @RawResponse()
  async admin(@Req() req: ExpressRequest, @Res() res: ExpressResponse) {
    const response = await this.setup.admin(this.adapter.toWebRequest(req));
    this.adapter.sendWebResponse(res, response);
  }
}
