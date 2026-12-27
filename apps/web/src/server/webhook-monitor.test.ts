import {
  ERROR_CODES,
  platformSchema,
  webhookOutcomeSchema,
} from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import { recordWebhook } from "./admin/request-samples";
import { ApiFailure } from "./http";
import { InvalidWebhookSignature, trackWebhook } from "./webhook-monitor";

vi.mock("./admin/request-samples", () => ({ recordWebhook: vi.fn() }));

it("counts each POST once and preserves the original handler error", async () => {
  const { youtube } = platformSchema.enum;
  const o = webhookOutcomeSchema.enum;
  await trackWebhook(youtube, async () => o.duplicate);
  expect(recordWebhook).toHaveBeenCalledWith(youtube, o.duplicate);
  const cases = [
    [new InvalidWebhookSignature("signature"), o.invalidSignature],
    [new ApiFailure(ERROR_CODES.FORBIDDEN, "subscription"), o.rejected],
    [new ApiFailure(ERROR_CODES.VALIDATION_ERROR, "body"), o.rejected],
    [
      new ApiFailure(
        ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
        "configuration",
      ),
      o.failed,
    ],
    [new Error("database"), o.failed],
  ] as const;
  for (const [error, outcome] of cases) {
    await expect(
      trackWebhook(youtube, async () => {
        throw error;
      }),
    ).rejects.toBe(error);
    expect(recordWebhook).toHaveBeenLastCalledWith(youtube, outcome);
  }
  expect(recordWebhook).toHaveBeenCalledTimes(cases.length + 1);
});
