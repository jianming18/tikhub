import {
  ApiFailure,
  ERROR_CODES,
  type ErrorCode,
  responseStatuses,
} from "@tikhub/shared";
import {
  attachmentDisposition,
  itemError,
  okJson,
  parseInput,
  parseJsonBody,
  parseJsonBytes,
  queryInput,
  readBoundedBody,
} from "@tikhub/shared/server";
import { recordWebError } from "./web-errors";

export {
  ApiFailure,
  attachmentDisposition,
  itemError,
  okJson,
  parseInput,
  parseJsonBody,
  parseJsonBytes,
  queryInput,
  readBoundedBody,
  responseStatuses,
};

const headers = { "Cache-Control": "private, no-store" };
type Details = Record<string, unknown>;
type ErrorLogger = { error: (context: object, message: string) => void };

export function errorJson(
  code: ErrorCode,
  message: string,
  status = responseStatuses[code],
  details?: Details,
) {
  void recordWebError({ page: "api", code, status }).catch(() =>
    console.error("Web log unavailable", code),
  );
  return Response.json(
    { ok: false, error: { code, message, details } },
    {
      status,
      headers,
    },
  );
}

export function handleApiError(error: unknown, logger: ErrorLogger) {
  if (error instanceof ApiFailure) {
    return errorJson(error.code, error.message, undefined, error.details);
  }
  // Driver and SMTP exceptions can embed credentials, SQL parameters or reset links.
  logger.error({}, "Unhandled API request failure");
  return errorJson(ERROR_CODES.INTERNAL_ERROR, "An internal error occurred");
}
