import { Injectable } from "@nestjs/common";
import { creatorFor } from "@tikhub/accounts";
import { DatabaseService } from "../../common/database.service.js";
import { PlatformGateService } from "../../common/platform-gate.service.js";
import { getApiEnv } from "../../config/env.js";
import { SessionService } from "../auth/session.service.js";

@Injectable()
export class PublishCreatorService {
  constructor(
    private readonly database: DatabaseService,
    private readonly sessions: SessionService,
    private readonly platformGate: PlatformGateService,
  ) {}

  creatorFor(owner: string, id: string) {
    return creatorFor(this.database.getDb(), owner, id, {
      master: getApiEnv().ENCRYPTION_MASTER_KEY,
      gate: (platform) => this.platformGate.forPlatform(platform),
      siteOrigin: () => this.sessions.siteOrigin(),
    });
  }
}
