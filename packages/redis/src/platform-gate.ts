import { ApiFailure, ERROR_CODES, type Platform } from "@tikhub/shared";
import type { Redis } from "ioredis";
import { PlatformBudgetExceeded, platformGate } from "./limits.js";

export function createPlatformGate({
  core,
}: {
  core: () => { core: Redis; prefix: string };
}) {
  return (platform: Platform): ReturnType<typeof platformGate> => {
    return async (endpoint, signal) => {
      try {
        const { core: client, prefix } = core();
        await platformGate(client, prefix, platform)(endpoint, signal);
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
  };
}
