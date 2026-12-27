import { Injectable } from "@nestjs/common";
import {
  type Authorize,
  type AuthRuntime,
  createAuthRuntime,
} from "@tikhub/auth";
import {
  defaultTierId,
  findUserByEmail,
  isInitialized,
  readSetting,
  registrationEnabled,
} from "@tikhub/db";
import { DatabaseService } from "../../common/database.service.js";
import { LoggerService } from "../../common/logger.service.js";
import { RateLimitService } from "../../common/rate-limit.service.js";
import { RedisService } from "../../common/redis.service.js";
import { getApiEnv } from "../../config/env.js";

@Injectable()
export class SessionService {
  private readonly runtime: AuthRuntime;

  constructor(
    database: DatabaseService,
    redis: RedisService,
    rateLimit: RateLimitService,
    logger: LoggerService,
  ) {
    this.runtime = createAuthRuntime({
      getEnv: () => getApiEnv(),
      getDb: () => database.getDb(),
      isInitialized: (db) => isInitialized(db),
      readSetting: (key, db) => readSetting(key, db),
      registrationEnabled: (db) => registrationEnabled(db),
      defaultTierId: (db) => defaultTierId(db),
      findUserByEmail: (email, db) => findUserByEmail(email, db),
      getRedis: () => redis.getAppRedis(),
      limitAuthAttempt: (operation, identity) =>
        rateLimit.limitAuthAttempt(operation, identity),
      limitAuthRequest: (request, operation) =>
        rateLimit.limitAuthRequest(request, operation),
      logger: { error: (message) => logger.error({}, message) },
    });
  }

  get authLinkSeconds() {
    return this.runtime.authLinkSeconds;
  }

  siteOrigin() {
    return this.runtime.siteOrigin();
  }

  authOrigin(headers: Headers) {
    return this.runtime.authOrigin(headers);
  }

  getAuth(...args: Parameters<AuthRuntime["getAuth"]>) {
    return this.runtime.getAuth(...args);
  }

  readSession(headers: Headers, authorize?: Authorize) {
    return this.runtime.readSession(headers, authorize);
  }

  getSessionUser(headers: Headers, authorize?: Authorize) {
    return this.runtime.getSessionUser(headers, authorize);
  }

  requireUser(headers: Headers, options?: { authorize: Authorize }) {
    return this.runtime.requireUser(headers, options);
  }

  requireAdmin(headers: Headers) {
    return this.runtime.requireAdmin(headers);
  }

  assertAuthOrigin(request: Request) {
    return this.runtime.assertAuthOrigin(request);
  }

  assertAuthOriginHeaders(headers: Headers) {
    return this.runtime.assertAuthOrigin(
      new Request("http://internal/", { headers }),
    );
  }

  runAuthPost(
    request: Request,
    endpoint: string,
    body: object,
    requireEmailVerification?: boolean,
  ) {
    return this.runtime.runAuthPost(
      request,
      endpoint,
      body,
      requireEmailVerification,
    );
  }

  readAuthError(response: Response) {
    return this.runtime.readAuthError(response);
  }

  authFailure(code: string | undefined) {
    return this.runtime.authFailure(code);
  }

  authSuccess(
    message: Parameters<AuthRuntime["authSuccess"]>[0],
    upstream?: Response,
    status?: number,
  ) {
    return this.runtime.authSuccess(message, upstream, status);
  }

  authGet(request: Request, endpoint: string) {
    return this.runtime.authGet(request, endpoint);
  }

  authPost(request: Request, endpoint: string) {
    return this.runtime.authPost(request, endpoint);
  }

  readMailer() {
    return this.runtime.readMailer();
  }

  requireMailer() {
    return this.runtime.requireMailer();
  }

  createMailer(config: Parameters<AuthRuntime["createMailer"]>[0]) {
    return this.runtime.createMailer(config);
  }

  revokeSessions(...args: Parameters<AuthRuntime["revokeSessions"]>) {
    return this.runtime.revokeSessions(...args);
  }

  clearSessionCache(...args: Parameters<AuthRuntime["clearSessionCache"]>) {
    return this.runtime.clearSessionCache(...args);
  }
}
