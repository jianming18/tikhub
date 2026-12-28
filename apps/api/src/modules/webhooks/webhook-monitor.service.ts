import { Injectable } from "@nestjs/common";
import {
  ApiFailure,
  ERROR_CODES,
  type Platform,
  webhookOutcomeSchema,
} from "@tikhub/shared";
import { RequestSamplesService } from "../../common/request-samples.service.js";

const outcome = webhookOutcomeSchema.enum;

export class InvalidWebhookSignature extends ApiFailure {
  constructor(message: string) {
    super(ERROR_CODES.FORBIDDEN, message);
  }
}

@Injectable()
export class WebhookMonitorService {
  constructor(private readonly samples: RequestSamplesService) {}

  // Keep verification failures separate from other 403s such as expired subscriptions.
  async trackWebhook(
    platform: Platform,
    process: () => Promise<(typeof webhookOutcomeSchema.options)[number]>,
  ) {
    try {
      this.samples.recordWebhook(platform, await process());
    } catch (error) {
      const rejected =
        error instanceof ApiFailure &&
        (error.code === ERROR_CODES.FORBIDDEN ||
          error.code === ERROR_CODES.VALIDATION_ERROR);
      this.samples.recordWebhook(
        platform,
        error instanceof InvalidWebhookSignature
          ? outcome.invalidSignature
          : rejected
            ? outcome.rejected
            : outcome.failed,
      );
      throw error;
    }
  }
}
