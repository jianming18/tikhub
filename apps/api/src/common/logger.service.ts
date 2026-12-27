import { Injectable } from "@nestjs/common";
import { createLogger } from "@tikhub/shared/server";

@Injectable()
export class LoggerService {
  private readonly logger = createLogger({ service: "api" });

  error(context: object, message: string) {
    this.logger.error(context, message);
  }

  warn(context: object, message: string) {
    this.logger.warn(context, message);
  }

  info(context: object, message: string) {
    this.logger.info(context, message);
  }
}
