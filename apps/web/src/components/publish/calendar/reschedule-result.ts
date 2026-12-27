import { ERROR_CODES, type ErrorCode } from "@tikhub/shared";

export function rescheduleRefresh(code: ErrorCode) {
  switch (code) {
    case ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS:
    case ERROR_CODES.PUBLISH_TARGET_CONFLICT:
    case ERROR_CODES.NOT_FOUND:
      return "record";
    case ERROR_CODES.DAILY_PUBLISH_LIMIT_EXCEEDED:
      return "quota";
    default:
      return undefined;
  }
}
