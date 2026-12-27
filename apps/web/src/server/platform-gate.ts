import { PlatformBudgetExceeded, platformGate } from "@tikhub/redis";
import { ERROR_CODES, type Platform } from "@tikhub/shared";
import { ApiFailure } from "./http";
import { webCore } from "./redis";

export function webPlatformGate(
  platform: Platform,
): ReturnType<typeof platformGate> {
  return async (endpoint, signal) => {
    try {
      const { core, prefix } = webCore();
      await platformGate(core, prefix, platform)(endpoint, signal);
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof PlatformBudgetExceeded)
        throw new ApiFailure(
          ERROR_CODES.RATE_LIMITED,
          "Platform request budget exhausted",
        );
      throw new ApiFailure(
        ERROR_CODES.RATE_LIMIT_UNAVAILABLE,
        "Platform request budget unavailable",
      );
    }
  };
}
