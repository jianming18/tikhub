import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { PublishController } from "./publish.controller.js";
import { PublishBatchesService } from "./publish-batches.service.js";
import { PublishCalendarService } from "./publish-calendar.service.js";
import { PublishCreatorService } from "./publish-creator.service.js";
import { PublishGroupsService } from "./publish-groups.service.js";
import { PublishSchedulingService } from "./publish-scheduling.service.js";
import { PublishSubmitService } from "./publish-submit.service.js";
import { PublishingService } from "./publishing.service.js";
import { ReportsService } from "./reports.service.js";

@Module({
  imports: [AuthModule],
  controllers: [PublishController],
  providers: [
    PublishingService,
    PublishSubmitService,
    PublishSchedulingService,
    PublishCalendarService,
    PublishBatchesService,
    PublishGroupsService,
    PublishCreatorService,
    ReportsService,
  ],
  exports: [
    PublishingService,
    PublishSubmitService,
    PublishSchedulingService,
    PublishCalendarService,
    PublishBatchesService,
    PublishGroupsService,
    PublishCreatorService,
    ReportsService,
  ],
})
export class PublishModule {}
