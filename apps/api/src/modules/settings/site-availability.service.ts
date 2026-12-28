import { Injectable } from "@nestjs/common";
import { readSiteAvailability, writeSiteAvailability } from "@tikhub/db";
import type { SiteAvailabilityWrite } from "@tikhub/shared";
import { DatabaseService } from "../../common/database.service.js";

@Injectable()
export class SiteAvailabilityService {
  constructor(private readonly database: DatabaseService) {}

  read() {
    return readSiteAvailability(this.database.getDb());
  }

  write(input: SiteAvailabilityWrite, adminId: string) {
    return writeSiteAvailability(input, adminId, this.database.getDb());
  }
}
