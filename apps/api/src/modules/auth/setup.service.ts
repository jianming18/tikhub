import { Injectable } from "@nestjs/common";
import {
  cleanupSetupToken,
  setupAdmin as runSetupAdmin,
  setupPreflight as runSetupPreflight,
  type SetupDeps,
} from "@tikhub/auth";
import { defaultTierId, isInitialized } from "@tikhub/db";
import { DatabaseService } from "../../common/database.service.js";
import { LoggerService } from "../../common/logger.service.js";
import { RateLimitService } from "../../common/rate-limit.service.js";
import { getSetupEnv, removeSetupTokenFile } from "../../config/env.js";
import { SessionService } from "./session.service.js";

@Injectable()
export class SetupService {
  constructor(
    private readonly database: DatabaseService,
    private readonly sessions: SessionService,
    private readonly rateLimit: RateLimitService,
    private readonly logger: LoggerService,
  ) {}

  private cleanup() {
    cleanupSetupToken({
      removeSetupTokenFile,
      logger: { error: (message) => this.logger.error({}, message) },
    });
  }

  private deps(): SetupDeps {
    return {
      getDb: () => this.database.getDb(),
      isInitialized: (db) => isInitialized(db),
      defaultTierId: (db) => defaultTierId(db),
      getSetupEnv: () => getSetupEnv(),
      limitAuthRequest: (request, operation) =>
        this.rateLimit.limitAuthRequest(request, operation),
      logger: { error: (message) => this.logger.error({}, message) },
      assertAuthOrigin: (request) => this.sessions.assertAuthOrigin(request),
      runAuthPost: (request, endpoint, body, requireEmailVerification) =>
        this.sessions.runAuthPost(
          request,
          endpoint,
          body,
          requireEmailVerification,
        ),
      authSuccess: (message, upstream, status) =>
        this.sessions.authSuccess(message, upstream, status),
      cleanupSetupToken: () => this.cleanup(),
    };
  }

  async status() {
    const initialized = await isInitialized(this.database.getDb());
    // The health check also recovers a crash between commit and file removal.
    if (initialized) this.cleanup();
    return { initialized };
  }

  preflight(request: Request) {
    return runSetupPreflight(request, this.deps());
  }

  admin(request: Request) {
    return runSetupAdmin(request, this.deps());
  }
}
