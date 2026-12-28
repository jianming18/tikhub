import { Controller, HttpCode, Post, Req } from "@nestjs/common";
import {
  type ProfileUser,
  publishCoverConfirmedSchema,
  publishCoverInputSchema,
} from "@tikhub/shared";
import type { Request as ExpressRequest } from "express";
import { CurrentUser, RequireUser } from "../../common/decorators.js";
import { parseBody } from "../../common/request.js";
import { PublishCoverService } from "./publish-cover.service.js";

@Controller("publish/covers")
export class PublishCoversController {
  constructor(private readonly covers: PublishCoverService) {}

  @Post("presign")
  @RequireUser()
  @HttpCode(200)
  async presign(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    const input = await parseBody(req, publishCoverInputSchema);
    return this.covers.reserveCover(user.id, input);
  }

  @Post("complete")
  @RequireUser()
  @HttpCode(200)
  async complete(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    const { coverFileId } = await parseBody(req, publishCoverConfirmedSchema);
    return this.covers.completeCover(user.id, coverFileId);
  }
}
