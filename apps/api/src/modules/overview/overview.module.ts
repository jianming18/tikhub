import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { CacheService } from "./cache.service.js";
import { InsightsService } from "./insights.service.js";
import { OverviewController } from "./overview.controller.js";
import { OverviewService } from "./overview.service.js";
import { ReportsService } from "./reports.service.js";

@Module({
  imports: [AuthModule],
  controllers: [OverviewController],
  providers: [OverviewService, InsightsService, ReportsService, CacheService],
  exports: [OverviewService, InsightsService, ReportsService, CacheService],
})
export class OverviewModule {}
