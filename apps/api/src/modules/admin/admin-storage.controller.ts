import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import {
  type ProfileUser,
  storageNodeInputSchema,
  storageNodePatchSchema,
  storagePreflightSchema,
} from "@tikhub/shared";
import type { Request as ExpressRequest } from "express";
import { CurrentUser, RequireAdmin } from "../../common/decorators.js";
import { parseBody } from "../../common/request.js";
import { AdminStorageService } from "./admin-storage.service.js";
import { R2PreflightService } from "./r2-preflight.service.js";

@Controller("admin")
@RequireAdmin()
export class AdminStorageController {
  constructor(
    private readonly storage: AdminStorageService,
    private readonly preflight: R2PreflightService,
  ) {}

  @Get("storage-nodes")
  list() {
    return this.storage.listNodes();
  }

  @Post("storage-nodes")
  @HttpCode(200)
  async create(@CurrentUser() admin: ProfileUser, @Req() req: ExpressRequest) {
    return this.storage.saveNode(
      await parseBody(req, storageNodeInputSchema),
      undefined,
      admin.id,
    );
  }

  @Post("storage-nodes/preflight")
  @HttpCode(200)
  async preflightCheck(@Req() req: ExpressRequest) {
    return this.preflight.inspectR2(
      await parseBody(req, storagePreflightSchema),
    );
  }

  @Post("storage-nodes/recalibrate")
  @HttpCode(200)
  recalibrate(@CurrentUser() admin: ProfileUser) {
    return this.storage.recalibrateNodes(admin.id);
  }

  @Patch("storage-nodes/:id")
  async update(
    @CurrentUser() admin: ProfileUser,
    @Param("id") id: string,
    @Req() req: ExpressRequest,
  ) {
    return this.storage.saveNode(
      await parseBody(req, storageNodePatchSchema),
      id,
      admin.id,
    );
  }

  @Delete("storage-nodes/:id")
  remove(@CurrentUser() admin: ProfileUser, @Param("id") id: string) {
    return this.storage.deleteNode(id, admin.id);
  }

  @Post("storage-nodes/:id/sync")
  @HttpCode(202)
  sync(@CurrentUser() admin: ProfileUser, @Param("id") id: string) {
    return this.storage.syncNode(id, admin.id);
  }

  @Post("storage-nodes/:id/test")
  @HttpCode(200)
  test(@Param("id") id: string) {
    return this.storage.checkNode(id);
  }
}
