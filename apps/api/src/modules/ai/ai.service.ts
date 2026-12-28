import { Injectable } from "@nestjs/common";
import { createAiRuntime } from "@tikhub/ai";
import { readSetting } from "@tikhub/db";
import type { AiGenerateInput } from "@tikhub/shared";
import { DatabaseService } from "../../common/database.service.js";
import { LoggerService } from "../../common/logger.service.js";
import { getApiEnv } from "../../config/env.js";

@Injectable()
export class AiService {
  private readonly runtime: ReturnType<typeof createAiRuntime>;

  constructor(database: DatabaseService, logger: LoggerService) {
    this.runtime = createAiRuntime({
      readSetting: (key) => readSetting(key, database.getDb()),
      getDb: () => database.getDb(),
      getEnv: () => getApiEnv(),
      logger: {
        warn: (context, message) => logger.warn(context, message),
      },
    });
  }

  aiAvailability() {
    return this.runtime.aiAvailability();
  }

  generateCopy(input: AiGenerateInput) {
    return this.runtime.generateCopy(input);
  }

  invalidCopy() {
    return this.runtime.invalidCopy();
  }

  requireAi() {
    return this.runtime.requireAi();
  }

  requestText(
    config: Parameters<ReturnType<typeof createAiRuntime>["requestText"]>[0],
    systemPrompt: string,
    userPrompt: string,
  ) {
    return this.runtime.requestText(config, systemPrompt, userPrompt);
  }
}
