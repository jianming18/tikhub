import {
  ERROR_CODES,
  type Platform,
  webhookOutcomeSchema,
} from "@tikhub/shared";
import { recordWebhook } from "./admin/request-samples";
import { ApiFailure } from "./http";

const outcome = webhookOutcomeSchema.enum;
export class InvalidWebhookSignature extends ApiFailure {
  constructor(message: string) {
    super(ERROR_CODES.FORBIDDEN, message);
  }
}

// Keep verification failures separate from other 403s such as expired subscriptions.
export async function trackWebhook(
  platform: Platform,
  process: () => Promise<(typeof webhookOutcomeSchema.options)[number]>,
) {
  try {
    recordWebhook(platform, await process());
  } catch (error) {
    const rejected =
      error instanceof ApiFailure &&
      (error.code === ERROR_CODES.FORBIDDEN ||
        error.code === ERROR_CODES.VALIDATION_ERROR);
    recordWebhook(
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
