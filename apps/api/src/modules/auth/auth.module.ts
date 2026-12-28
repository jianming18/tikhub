import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AccessGuard } from "../../common/access.guard.js";
import { AuthController } from "./auth.controller.js";
import { ClientErrorsController } from "./client-errors.controller.js";
import { ClientErrorsService } from "./client-errors.service.js";
import { DeviceSessionsService } from "./device-sessions.service.js";
import { MailerService } from "./mailer.service.js";
import { SessionService } from "./session.service.js";
import { SetupController } from "./setup.controller.js";
import { SetupService } from "./setup.service.js";
import { SiteController } from "./site.controller.js";
import { TourController } from "./tour.controller.js";
import { TourService } from "./tour.service.js";

@Module({
  controllers: [
    AuthController,
    SetupController,
    SiteController,
    ClientErrorsController,
    TourController,
  ],
  providers: [
    SessionService,
    DeviceSessionsService,
    MailerService,
    SetupService,
    TourService,
    ClientErrorsService,
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
  exports: [SessionService, DeviceSessionsService, MailerService],
})
export class AuthModule {}
