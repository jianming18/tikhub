import { Controller, Get } from "@nestjs/common";
import type { ProfileUser } from "@tikhub/shared";
import { CurrentUser, RequireAdmin } from "../../common/decorators.js";
import { AdminOpsService } from "./admin-ops.service.js";

@Controller("admin")
@RequireAdmin()
export class AdminHealthController {
  constructor(private readonly ops: AdminOpsService) {}

  @Get("health")
  health(@CurrentUser() admin: ProfileUser) {
    return this.ops.health(admin.id);
  }
}
