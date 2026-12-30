import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { AnalyticsController } from "./analytics.controller.js";
import { AnalyticsService } from "./analytics.service.js";
import { CacheService } from "./cache.service.js";
import { ReportsService } from "./reports.service.js";

@Module({
  imports: [AuthModule],
  controllers: [AnalyticsController],
  providers: [AnalyticsService, ReportsService, CacheService],
  exports: [AnalyticsService, ReportsService, CacheService],
})
export class AnalyticsModule {}
