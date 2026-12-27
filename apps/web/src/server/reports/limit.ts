import { fixedWindow } from "@tikhub/redis";
import { ERROR_CODES } from "@tikhub/shared";
import { ApiFailure, errorJson } from "../http";
import { webRedis } from "../redis";

export const exportWindowSeconds = 60;
export const exportRequestsPerWindow = 5;

export async function consumeExportBudget(owner: string) {
  try {
    const { core, limitKey } = webRedis();
    return await fixedWindow(
      core,
      limitKey("export", owner),
      exportRequestsPerWindow,
      exportWindowSeconds,
    );
  } catch {
    throw new ApiFailure(
      ERROR_CODES.RATE_LIMIT_UNAVAILABLE,
      "Rate limit service unavailable",
    );
  }
}

export function exportRateLimited(retryAfter: number) {
  const response = errorJson(
    ERROR_CODES.RATE_LIMITED,
    "Too many report exports",
  );
  response.headers.set("Retry-After", String(retryAfter));
  return response;
}
