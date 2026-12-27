import { Module } from "@nestjs/common";
import { GovernanceCollectionsService } from "@tikhub/db";
import { DatabaseService } from "../../common/database.service.js";
import { AuthModule } from "../auth/auth.module.js";
import { AccountCleanupService } from "./account-cleanup.service.js";
import { AccountGovernanceService } from "./account-governance.service.js";
import { AccountsController } from "./accounts.controller.js";
import { AccountsService } from "./accounts.service.js";
import { OAuthController } from "./oauth.controller.js";
import { OAuthService } from "./oauth.service.js";
import { PlatformTrafficService } from "./platform-traffic.service.js";

@Module({
  imports: [AuthModule],
  controllers: [AccountsController, OAuthController],
  providers: [
    AccountsService,
    AccountGovernanceService,
    AccountCleanupService,
    OAuthService,
    PlatformTrafficService,
    {
      provide: GovernanceCollectionsService,
      useFactory: (database: DatabaseService) =>
        new GovernanceCollectionsService(() => database.getDb()),
      inject: [DatabaseService],
    },
  ],
  exports: [
    AccountsService,
    AccountGovernanceService,
    AccountCleanupService,
    OAuthService,
    PlatformTrafficService,
  ],
})
export class AccountsModule {}
