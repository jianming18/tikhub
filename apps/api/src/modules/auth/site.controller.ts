import { Controller, Get } from "@nestjs/common";
import { readSiteAvailability } from "@tikhub/db";
import { activeSiteStatus } from "@tikhub/shared";
import { DatabaseService } from "../../common/database.service.js";
import { CacheControl, Public } from "../../common/decorators.js";

@Public()
@Controller("site")
export class SiteController {
  constructor(private readonly database: DatabaseService) {}

  @Get("status")
  @CacheControl("no-store")
  async status() {
    return activeSiteStatus(await readSiteAvailability(this.database.getDb()));
  }
}
