import { Global, Module } from "@nestjs/common";
import { DatabaseService } from "./database.service.js";
import { LoggerService } from "./logger.service.js";
import { RedisService } from "./redis.service.js";
import { WebResponseAdapter } from "./web-response.adapter.js";

@Global()
@Module({
  providers: [LoggerService, DatabaseService, RedisService, WebResponseAdapter],
  exports: [LoggerService, DatabaseService, RedisService, WebResponseAdapter],
})
export class CommonModule {}
