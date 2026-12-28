import { Global, Module } from "@nestjs/common";
import { DatabaseService } from "./database.service.js";
import { LoggerService } from "./logger.service.js";
import { PlatformGateService } from "./platform-gate.service.js";
import { R2Service } from "./r2.service.js";
import { RateLimitService } from "./rate-limit.service.js";
import { RedisService } from "./redis.service.js";
import { RequestSamplesService } from "./request-samples.service.js";
import { WebErrorsService } from "./web-errors.service.js";
import { WebResponseAdapter } from "./web-response.adapter.js";

@Global()
@Module({
  providers: [
    LoggerService,
    DatabaseService,
    RedisService,
    WebResponseAdapter,
    WebErrorsService,
    RequestSamplesService,
    RateLimitService,
    PlatformGateService,
    R2Service,
  ],
  exports: [
    LoggerService,
    DatabaseService,
    RedisService,
    WebResponseAdapter,
    WebErrorsService,
    RequestSamplesService,
    RateLimitService,
    PlatformGateService,
    R2Service,
  ],
})
export class CommonModule {}
