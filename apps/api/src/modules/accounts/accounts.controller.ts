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
  accountPauseSchema,
  accountProfilePatchSchema,
  accountQuerySchema,
  collectionNameSchema,
  type ProfileUser,
  paginationQuerySchema,
  userRoleSchema,
} from "@tikhub/shared";
import type { Request as ExpressRequest } from "express";
import { z } from "zod";
import {
  AdminIfScopeAll,
  AllowPendingConsent,
  CurrentUser,
  RequireUser,
} from "../../common/decorators.js";
import { parseBody, queryInput } from "../../common/request.js";
import { AccountGovernanceService } from "./account-governance.service.js";
import { AccountsService } from "./accounts.service.js";

const accountListQuerySchema = accountQuerySchema.extend({
  search: z.string().optional(),
});

@Controller("accounts")
export class AccountsController {
  constructor(
    private readonly accounts: AccountsService,
    private readonly governance: AccountGovernanceService,
  ) {}

  @Get("groups")
  @RequireUser()
  listGroups(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    return this.accounts.listGroups(
      user.id,
      queryInput(req, paginationQuerySchema),
    );
  }

  @Post("groups")
  @RequireUser()
  @HttpCode(201)
  async createGroup(
    @CurrentUser() user: ProfileUser,
    @Req() req: ExpressRequest,
  ) {
    const { name } = await parseBody(req, collectionNameSchema);
    return this.accounts.createGroup(user.id, name);
  }

  @Get("groups/:id")
  @RequireUser()
  getGroup(@CurrentUser() user: ProfileUser, @Param("id") id: string) {
    return this.accounts.getGroup(user.id, id);
  }

  @Patch("groups/:id")
  @RequireUser()
  async updateGroup(
    @CurrentUser() user: ProfileUser,
    @Param("id") id: string,
    @Req() req: ExpressRequest,
  ) {
    const { name } = await parseBody(req, collectionNameSchema);
    return this.accounts.updateGroup(user.id, id, name);
  }

  @Delete("groups/:id")
  @RequireUser()
  deleteGroup(@CurrentUser() user: ProfileUser, @Param("id") id: string) {
    return this.accounts.deleteGroup(user.id, id);
  }

  @Get()
  @AdminIfScopeAll()
  list(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    const query = queryInput(req, accountListQuerySchema);
    return this.accounts.accountsWithTraffic(
      user.id,
      query.groupId,
      user.role === userRoleSchema.enum.admin,
      query.search,
    );
  }

  @Get(":id/creator-info")
  @RequireUser()
  creatorInfo(@CurrentUser() user: ProfileUser, @Param("id") id: string) {
    return this.accounts.creatorInfo(user.id, id);
  }

  @Get(":id/details")
  @RequireUser()
  details(@CurrentUser() user: ProfileUser, @Param("id") id: string) {
    return this.governance.getDetails(user.id, id);
  }

  @Patch(":id/profile")
  @RequireUser()
  async updateProfile(
    @CurrentUser() user: ProfileUser,
    @Param("id") id: string,
    @Req() req: ExpressRequest,
  ) {
    const patch = await parseBody(req, accountProfilePatchSchema);
    return this.governance.updateProfile(user.id, id, patch);
  }

  @Delete(":id")
  @RequireUser()
  @AllowPendingConsent()
  unlink(@CurrentUser() user: ProfileUser, @Param("id") id: string) {
    return this.accounts.unlink(user.id, id);
  }

  @Patch(":id")
  @RequireUser()
  async pause(
    @CurrentUser() user: ProfileUser,
    @Param("id") id: string,
    @Req() req: ExpressRequest,
  ) {
    const { paused } = await parseBody(req, accountPauseSchema);
    return this.governance.setPause(user.id, id, paused);
  }

  @Post(":id/sync")
  @RequireUser()
  @HttpCode(200)
  sync(@CurrentUser() user: ProfileUser, @Param("id") id: string) {
    return this.accounts.sync(user.id, id);
  }
}
