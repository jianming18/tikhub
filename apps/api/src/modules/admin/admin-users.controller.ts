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
  adminUsersQuerySchema,
  adminUserUpdateSchema,
  type ProfileUser,
  quotaTierInputSchema,
  quotaTierPatchSchema,
} from "@tikhub/shared";
import type { Request as ExpressRequest } from "express";
import { CurrentUser, RequireAdmin } from "../../common/decorators.js";
import { parseBody, queryInput } from "../../common/request.js";
import { AdminUsersService } from "./admin-users.service.js";

@Controller("admin")
@RequireAdmin()
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get("quota-tiers")
  listTiers() {
    return this.users.listTiers();
  }

  @Post("quota-tiers")
  @HttpCode(200)
  async createTier(
    @CurrentUser() admin: ProfileUser,
    @Req() req: ExpressRequest,
  ) {
    return this.users.saveTier(
      await parseBody(req, quotaTierInputSchema),
      undefined,
      admin.id,
    );
  }

  @Patch("quota-tiers/:id")
  async updateTier(
    @CurrentUser() admin: ProfileUser,
    @Param("id") id: string,
    @Req() req: ExpressRequest,
  ) {
    return this.users.saveTier(
      await parseBody(req, quotaTierPatchSchema),
      id,
      admin.id,
    );
  }

  @Delete("quota-tiers/:id")
  deleteTier(@CurrentUser() admin: ProfileUser, @Param("id") id: string) {
    return this.users.deleteTier(id, admin.id);
  }

  @Get("users")
  list(@Req() req: ExpressRequest) {
    return this.users.listUsers(queryInput(req, adminUsersQuerySchema));
  }

  @Patch("users/:id")
  async update(
    @CurrentUser() admin: ProfileUser,
    @Param("id") id: string,
    @Req() req: ExpressRequest,
  ) {
    return this.users.updateUser(
      id,
      await parseBody(req, adminUserUpdateSchema),
      admin.id,
    );
  }

  @Delete("users/:id")
  remove(@CurrentUser() admin: ProfileUser, @Param("id") id: string) {
    return this.users.deleteUser(id, admin.id);
  }
}
