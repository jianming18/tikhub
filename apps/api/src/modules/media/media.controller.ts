import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import { GovernanceCollectionsService } from "@tikhub/db";
import {
  bulkDeleteSchema,
  bulkMoveSchema,
  bulkTagsSchema,
  collectionNameSchema,
  type ErrorCode,
  mediaDownloadQuerySchema,
  mediaOrganizationPatchSchema,
  mediaPresignSchema,
  mediaPutRetrySchema,
  mediaQuerySchema,
  multipartRequestSchema,
  type ProfileUser,
  paginationQuerySchema,
  responseStatuses,
  thumbnailRequestSchema,
} from "@tikhub/shared";
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from "express";
import { CurrentUser, RequireUser } from "../../common/decorators.js";
import { parseBody, queryInput } from "../../common/request.js";
import { WebErrorsService } from "../../common/web-errors.service.js";
import { MediaService } from "./media.service.js";
import { MediaListService } from "./media-list.service.js";
import { MediaOrganizationService } from "./media-organization.service.js";
import { MediaUploadService } from "./media-upload.service.js";
import { MultipartService } from "./multipart.service.js";

@Controller("media")
export class MediaController {
  constructor(
    private readonly list: MediaListService,
    private readonly organization: MediaOrganizationService,
    private readonly upload: MediaUploadService,
    private readonly multipart: MultipartService,
    private readonly media: MediaService,
    private readonly collections: GovernanceCollectionsService,
    private readonly webErrors: WebErrorsService,
  ) {}

  @Get()
  @RequireUser()
  listMedia(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    return this.list.listMedia(user.id, queryInput(req, mediaQuerySchema));
  }

  @Post("presign")
  @RequireUser()
  @HttpCode(200)
  async presign(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    const input = await parseBody(req, mediaPresignSchema);
    return this.upload.reserveMedia(user.id, input);
  }

  @Post("thumbnails")
  @RequireUser()
  @HttpCode(200)
  async thumbnails(
    @CurrentUser() user: ProfileUser,
    @Req() req: ExpressRequest,
  ) {
    const { mediaFileIds } = await parseBody(req, thumbnailRequestSchema);
    return this.organization.thumbnailMedia(user.id, mediaFileIds);
  }

  @Get("folders")
  @RequireUser()
  listFolders(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    return this.collections.list(
      "folders",
      user.id,
      queryInput(req, paginationQuerySchema),
    );
  }

  @Post("folders")
  @RequireUser()
  @HttpCode(201)
  async createFolder(
    @CurrentUser() user: ProfileUser,
    @Req() req: ExpressRequest,
  ) {
    const { name } = await parseBody(req, collectionNameSchema);
    return this.collections.write("folders", user.id, name);
  }

  @Get("folders/:id")
  @RequireUser()
  getFolder(@CurrentUser() user: ProfileUser, @Param("id") id: string) {
    return this.collections.get("folders", user.id, id);
  }

  @Patch("folders/:id")
  @RequireUser()
  async updateFolder(
    @CurrentUser() user: ProfileUser,
    @Param("id") id: string,
    @Req() req: ExpressRequest,
  ) {
    const { name } = await parseBody(req, collectionNameSchema);
    return this.collections.write("folders", user.id, name, id);
  }

  @Delete("folders/:id")
  @RequireUser()
  deleteFolder(@CurrentUser() user: ProfileUser, @Param("id") id: string) {
    return this.collections.delete("folders", user.id, id);
  }

  @Get("tags")
  @RequireUser()
  listTags(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    return this.collections.list(
      "tags",
      user.id,
      queryInput(req, paginationQuerySchema),
    );
  }

  @Post("tags")
  @RequireUser()
  @HttpCode(201)
  async createTag(
    @CurrentUser() user: ProfileUser,
    @Req() req: ExpressRequest,
  ) {
    const { name } = await parseBody(req, collectionNameSchema);
    return this.collections.write("tags", user.id, name);
  }

  @Get("tags/:id")
  @RequireUser()
  getTag(@CurrentUser() user: ProfileUser, @Param("id") id: string) {
    return this.collections.get("tags", user.id, id);
  }

  @Patch("tags/:id")
  @RequireUser()
  async updateTag(
    @CurrentUser() user: ProfileUser,
    @Param("id") id: string,
    @Req() req: ExpressRequest,
  ) {
    const { name } = await parseBody(req, collectionNameSchema);
    return this.collections.write("tags", user.id, name, id);
  }

  @Delete("tags/:id")
  @RequireUser()
  deleteTag(@CurrentUser() user: ProfileUser, @Param("id") id: string) {
    return this.collections.delete("tags", user.id, id);
  }

  @Post("bulk/delete")
  @RequireUser()
  @HttpCode(200)
  async bulkDelete(
    @CurrentUser() user: ProfileUser,
    @Req() req: ExpressRequest,
  ) {
    const input = await parseBody(req, bulkDeleteSchema);
    const data = await this.organization.deleteMediaBatch(user.id, input);
    await this.logFailures(data.results);
    return data;
  }

  @Post("bulk/move")
  @RequireUser()
  @HttpCode(200)
  async bulkMove(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    const input = await parseBody(req, bulkMoveSchema);
    return this.organization.moveMedia(user.id, input);
  }

  @Post("bulk/tags")
  @RequireUser()
  @HttpCode(200)
  async bulkTags(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    const input = await parseBody(req, bulkTagsSchema);
    return this.organization.tagMedia(user.id, input);
  }

  @Get(":id")
  @RequireUser()
  get(@CurrentUser() user: ProfileUser, @Param("id") id: string) {
    return this.list.getMediaFile(user.id, id);
  }

  @Delete(":id")
  @RequireUser()
  async remove(
    @CurrentUser() user: ProfileUser,
    @Param("id") id: string,
    @Res({ passthrough: true }) res: ExpressResponse,
  ) {
    const completed = await this.media.deleteMedia(user.id, id);
    res.status(completed ? 200 : 202);
    return null;
  }

  @Post(":id/cancel")
  @RequireUser()
  @HttpCode(202)
  async cancel(@CurrentUser() user: ProfileUser, @Param("id") id: string) {
    await this.media.deleteMedia(user.id, id, { pendingOnly: true });
    return null;
  }

  @Post(":id/complete")
  @RequireUser()
  @HttpCode(200)
  complete(@CurrentUser() user: ProfileUser, @Param("id") id: string) {
    return this.upload.completeMedia(user.id, id);
  }

  @Get(":id/inspection")
  @RequireUser()
  inspection(@CurrentUser() user: ProfileUser, @Param("id") id: string) {
    return this.list.inspection(user, id);
  }

  @Post(":id/multipart")
  @RequireUser()
  @HttpCode(200)
  async multipartUpload(
    @CurrentUser() user: ProfileUser,
    @Param("id") id: string,
    @Req() req: ExpressRequest,
  ) {
    const { part } = await parseBody(req, multipartRequestSchema);
    return this.multipart.multipartStep(user.id, id, part);
  }

  @Patch(":id/organization")
  @RequireUser()
  async organize(
    @CurrentUser() user: ProfileUser,
    @Param("id") id: string,
    @Req() req: ExpressRequest,
  ) {
    const patch = await parseBody(req, mediaOrganizationPatchSchema);
    return this.organization.organizeMedia(user.id, id, patch);
  }

  @Post(":id/presign-download")
  @RequireUser()
  @HttpCode(200)
  presignDownload(
    @CurrentUser() user: ProfileUser,
    @Param("id") id: string,
    @Req() req: ExpressRequest,
  ) {
    const { attachment } = queryInput(req, mediaDownloadQuerySchema);
    return this.upload.previewMedia(user.id, id, !!attachment);
  }

  @Post(":id/retry-upload")
  @RequireUser()
  @HttpCode(200)
  async retryUpload(
    @CurrentUser() user: ProfileUser,
    @Param("id") id: string,
    @Req() req: ExpressRequest,
  ) {
    const input = await parseBody(req, mediaPutRetrySchema);
    return this.upload.retryMediaPut(user.id, id, input);
  }

  private async logFailures(
    results: { id: string; error?: { code: ErrorCode } }[],
  ) {
    const codes = new Set(
      results.flatMap((row) => (row.error ? [row.error.code] : [])),
    );
    await Promise.all(
      [...codes].map((code) =>
        this.webErrors.recordBulkDeleteError(code, responseStatuses[code]),
      ),
    );
  }
}
