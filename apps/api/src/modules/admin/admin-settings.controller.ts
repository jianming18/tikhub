import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
} from "@nestjs/common";
import {
  adminSettingInputs,
  aiSettingsTestSchema,
  ERROR_CODES,
  type ProfileUser,
  platformCheckSchema,
  responseStatuses,
  smtpTestInputSchema,
} from "@tikhub/shared";
import type { Request as ExpressRequest } from "express";
import { CurrentUser, RequireAdmin } from "../../common/decorators.js";
import { parseBody } from "../../common/request.js";
import { WebErrorsService } from "../../common/web-errors.service.js";
import { AdminSettingsService } from "./admin-settings.service.js";
import { found } from "./found.js";

@Controller("admin")
@RequireAdmin()
export class AdminSettingsController {
  constructor(
    private readonly settings: AdminSettingsService,
    private readonly webErrors: WebErrorsService,
  ) {}

  @Get("settings")
  async get(@CurrentUser() admin: ProfileUser) {
    const settings = await this.settings.getSettings(admin.id);
    if (settings.invalidGroups?.length) {
      const code = ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE;
      await this.webErrors.recordInvalidSettings(code, responseStatuses[code]);
    }
    return settings;
  }

  @Put("settings/:domain")
  async save(
    @CurrentUser() admin: ProfileUser,
    @Param("domain") domain: string,
    @Req() req: ExpressRequest,
  ) {
    const key = found(
      Object.hasOwn(adminSettingInputs, domain)
        ? (domain as keyof typeof adminSettingInputs)
        : undefined,
    );
    return this.settings.saveSettings(
      key,
      await parseBody(req, adminSettingInputs[key]),
      admin.id,
    );
  }

  @Post("settings/ai/models")
  @HttpCode(200)
  async aiModels(@Req() req: ExpressRequest) {
    return this.settings.listAiModels(
      await parseBody(req, aiSettingsTestSchema),
    );
  }

  @Post("settings/ai/test")
  @HttpCode(200)
  async aiTest(@Req() req: ExpressRequest) {
    return this.settings.testAi(await parseBody(req, aiSettingsTestSchema));
  }

  @Post("settings/platform/check")
  @HttpCode(200)
  async platformCheck(@Req() req: ExpressRequest) {
    const { platform } = await parseBody(req, platformCheckSchema);
    return this.settings.checkPlatform(platform);
  }

  @Post("settings/smtp/test")
  @HttpCode(200)
  async smtpTest(@Req() req: ExpressRequest) {
    return this.settings.testSmtp(await parseBody(req, smtpTestInputSchema));
  }
}
