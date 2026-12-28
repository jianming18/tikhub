import { Module } from "@nestjs/common";
import { AccountsModule } from "../accounts/accounts.module.js";
import { AuthModule } from "../auth/auth.module.js";
import { SettingsController } from "./settings.controller.js";
import { SettingsService } from "./settings.service.js";
import { SiteAvailabilityService } from "./site-availability.service.js";

@Module({
  imports: [AuthModule, AccountsModule],
  controllers: [SettingsController],
  providers: [SettingsService, SiteAvailabilityService],
  exports: [SettingsService, SiteAvailabilityService],
})
export class SettingsModule {}
