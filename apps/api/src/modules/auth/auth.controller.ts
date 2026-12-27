import { Controller, Get, Param, Post, Req, Res } from "@nestjs/common";
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from "express";
import { Public, RawResponse } from "../../common/decorators.js";
import { WebResponseAdapter } from "../../common/web-response.adapter.js";
import { SessionService } from "./session.service.js";

@Public()
@RawResponse()
@Controller("auth")
export class AuthController {
  constructor(
    private readonly sessions: SessionService,
    private readonly adapter: WebResponseAdapter,
  ) {}

  @Get("config")
  async getConfig(@Req() req: ExpressRequest, @Res() res: ExpressResponse) {
    this.send(res, await this.sessions.authGet(this.web(req), "config"));
  }

  @Get("get-session")
  async getSession(@Req() req: ExpressRequest, @Res() res: ExpressResponse) {
    this.send(res, await this.sessions.authGet(this.web(req), "get-session"));
  }

  @Get("reset-password/:token")
  async resetPasswordGet(
    @Req() req: ExpressRequest,
    @Res() res: ExpressResponse,
    @Param("token") token: string,
  ) {
    this.send(
      res,
      await this.sessions.authGet(this.web(req), `reset-password/${token}`),
    );
  }

  @Get("verify-email")
  async verifyEmail(@Req() req: ExpressRequest, @Res() res: ExpressResponse) {
    this.send(res, await this.sessions.authGet(this.web(req), "verify-email"));
  }

  @Post("sign-up/email")
  async signUp(@Req() req: ExpressRequest, @Res() res: ExpressResponse) {
    this.send(
      res,
      await this.sessions.authPost(this.web(req), "sign-up/email"),
    );
  }

  @Post("sign-in/email")
  async signIn(@Req() req: ExpressRequest, @Res() res: ExpressResponse) {
    this.send(
      res,
      await this.sessions.authPost(this.web(req), "sign-in/email"),
    );
  }

  @Post("request-password-reset")
  async requestPasswordReset(
    @Req() req: ExpressRequest,
    @Res() res: ExpressResponse,
  ) {
    this.send(
      res,
      await this.sessions.authPost(this.web(req), "request-password-reset"),
    );
  }

  @Post("reset-password")
  async resetPassword(@Req() req: ExpressRequest, @Res() res: ExpressResponse) {
    this.send(
      res,
      await this.sessions.authPost(this.web(req), "reset-password"),
    );
  }

  @Post("sign-out")
  async signOut(@Req() req: ExpressRequest, @Res() res: ExpressResponse) {
    this.send(res, await this.sessions.authPost(this.web(req), "sign-out"));
  }

  private web(req: ExpressRequest) {
    return this.adapter.toWebRequest(req);
  }

  private send(res: ExpressResponse, response: Response) {
    this.adapter.sendWebResponse(res, response);
  }
}
