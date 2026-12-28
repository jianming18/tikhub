import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import {
  ApiFailure,
  accountDeleteSchema,
  ERROR_CODES,
  type ProfileUser,
  passwordChangeSchema,
  policyConsentSchema,
  profileUpdateSchema,
  userRoleSchema,
} from "@tikhub/shared";
import type { Request as ExpressRequest } from "express";
import {
  AllowPendingConsent,
  CurrentUser,
  RequireUser,
} from "../../common/decorators.js";
import { RateLimitService } from "../../common/rate-limit.service.js";
import { parseBody } from "../../common/request.js";
import { WebResponseAdapter } from "../../common/web-response.adapter.js";
import { SettingsService } from "./settings.service.js";

@Controller("settings")
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly rateLimit: RateLimitService,
    private readonly adapter: WebResponseAdapter,
  ) {}

  @Get("profile")
  @RequireUser()
  profile(@CurrentUser() user: ProfileUser) {
    return this.settings.getProfile(user.id);
  }

  @Patch("profile")
  @RequireUser()
  async updateProfile(
    @CurrentUser() user: ProfileUser,
    @Req() req: ExpressRequest,
  ) {
    const input = await parseBody(req, profileUpdateSchema);
    return this.settings.updateProfile(user.id, input);
  }

  @Post("password")
  @RequireUser()
  @HttpCode(200)
  async changePassword(
    @CurrentUser() user: ProfileUser,
    @Req() req: ExpressRequest,
  ) {
    const input = await parseBody(req, passwordChangeSchema);
    await this.rateLimit.limitAuthRequest(
      this.adapter.toWebRequest(req),
      "password",
    );
    await this.rateLimit.limitAuthAttempt("password", user.id);
    return this.settings.changePassword(user.id, input);
  }

  @Delete("account")
  @RequireUser()
  @AllowPendingConsent()
  async deleteAccount(
    @CurrentUser() user: ProfileUser,
    @Req() req: ExpressRequest,
  ) {
    if (user.role === userRoleSchema.enum.admin)
      throw new ApiFailure(
        ERROR_CODES.CANNOT_MODIFY_ADMIN,
        "Administrator cannot be deleted",
      );
    const { email } = await parseBody(req, accountDeleteSchema);
    return this.settings.deleteUser(user.id, email);
  }

  @Post("policies")
  @RequireUser()
  @AllowPendingConsent()
  @HttpCode(200)
  async acceptPolicies(
    @CurrentUser() user: ProfileUser,
    @Req() req: ExpressRequest,
  ) {
    await parseBody(req, policyConsentSchema);
    return this.settings.acceptPolicies(user.id);
  }
}
