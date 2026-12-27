import { Injectable } from "@nestjs/common";
import { accountTraffic, missingTraffic, siteTraffic } from "@tikhub/db";
import { DatabaseService } from "../../common/database.service.js";

@Injectable()
export class PlatformTrafficService {
  constructor(private readonly database: DatabaseService) {}

  accountTraffic(owner: string | null, ids: string[]) {
    return accountTraffic(owner, ids, this.database.getDb());
  }

  siteTraffic() {
    return siteTraffic(this.database.getDb());
  }

  get missingTraffic() {
    return missingTraffic;
  }
}
