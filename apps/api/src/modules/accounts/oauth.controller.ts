import { Controller, Get, Param, Req, Res } from "@nestjs/common";
import {
  oauthStartQuerySchema,
  type ProfileUser,
  platformSchema,
} from "@tikhub/shared";
import { parseInput } from "@tikhub/shared/server";
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from "express";
import {
  CurrentUser,
  RawResponse,
  RequireUser,
} from "../../common/decorators.js";
import { queryInput } from "../../common/request.js";
import { WebResponseAdapter } from "../../common/web-response.adapter.js";
import { SessionService } from "../auth/session.service.js";
import { OAuthService } from "./oauth.service.js";

@RawResponse()
@Controller("accounts/oauth")
export class OAuthController {
  constructor(
    private readonly oauth: OAuthService,
    private readonly sessions: SessionService,
    private readonly adapter: WebResponseAdapter,
  ) {}

  @Get(":platform/start")
  @RequireUser()
  async start(
    @Req() req: ExpressRequest,
    @Res() res: ExpressResponse,
    @Param("platform") platform: string,
    @CurrentUser() user: ProfileUser,
  ) {
    await this.sessions.assertAuthOriginHeaders(this.adapter.toHeaders(req));
    const parsed = parseInput(platformSchema, platform);
    const query = queryInput(req, oauthStartQuerySchema);
    const response = await this.oauth.start(
      user.id,
      parsed,
      query.accountId,
      req.headers.accept === "application/json",
    );
    this.adapter.sendWebResponse(res, response);
  }

  @Get(":platform/callback")
  @RequireUser()
  async callback(
    @Req() req: ExpressRequest,
    @Res() res: ExpressResponse,
    @Param("platform") platform: string,
    @CurrentUser() user: ProfileUser,
  ) {
    const parsed = parseInput(platformSchema, platform);
    const response = await this.oauth.finish(
      this.adapter.toWebRequest(req),
      user.id,
      parsed,
    );
    this.adapter.sendWebResponse(res, response);
  }
}
