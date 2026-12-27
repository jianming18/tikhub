import { Controller, Post, Req, Res } from "@nestjs/common";
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from "express";
import { Public, RawResponse } from "../../common/decorators.js";
import { WebResponseAdapter } from "../../common/web-response.adapter.js";
import { ClientErrorsService } from "./client-errors.service.js";

@Public()
@Controller("client-errors")
export class ClientErrorsController {
  constructor(
    private readonly service: ClientErrorsService,
    private readonly adapter: WebResponseAdapter,
  ) {}

  @Post()
  @RawResponse()
  async report(@Req() req: ExpressRequest, @Res() res: ExpressResponse) {
    const response = await this.service.report(this.adapter.toWebRequest(req));
    this.adapter.sendWebResponse(res, response);
  }
}
