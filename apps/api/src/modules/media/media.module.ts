import { Module } from "@nestjs/common";
import { GovernanceCollectionsService } from "@tikhub/db";
import { DatabaseService } from "../../common/database.service.js";
import { MediaController } from "./media.controller.js";
import { MediaService } from "./media.service.js";
import { MediaListService } from "./media-list.service.js";
import { MediaOrganizationService } from "./media-organization.service.js";
import { MediaThumbnailService } from "./media-thumbnail.service.js";
import { MediaUploadService } from "./media-upload.service.js";
import { MultipartService } from "./multipart.service.js";
import { PublishCoverService } from "./publish-cover.service.js";
import { PublishCoversController } from "./publish-covers.controller.js";
import { StorageService } from "./storage.service.js";
import { UploadLeaseService } from "./upload-lease.service.js";

@Module({
  controllers: [MediaController, PublishCoversController],
  providers: [
    MediaService,
    MediaListService,
    MediaOrganizationService,
    MediaUploadService,
    MultipartService,
    MediaThumbnailService,
    StorageService,
    UploadLeaseService,
    PublishCoverService,
    {
      provide: GovernanceCollectionsService,
      useFactory: (database: DatabaseService) =>
        new GovernanceCollectionsService(() => database.getDb()),
      inject: [DatabaseService],
    },
  ],
  exports: [
    MediaService,
    MediaListService,
    MediaOrganizationService,
    MediaUploadService,
    MultipartService,
    MediaThumbnailService,
    StorageService,
    UploadLeaseService,
    PublishCoverService,
  ],
})
export class MediaModule {}
