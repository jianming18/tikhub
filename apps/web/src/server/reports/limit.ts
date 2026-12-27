import { ERROR_CODES } from "@tikhub/shared";
import { errorJson } from "../http";
import { consumeExportBudget } from "../rate-limit";

export { consumeExportBudget };

export function exportRateLimited(retryAfter: number) {
  const response = errorJson(
    ERROR_CODES.RATE_LIMITED,
    "Too many report exports",
  );
  response.headers.set("Retry-After", String(retryAfter));
  return response;
}
