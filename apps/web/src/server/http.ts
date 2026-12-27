import { ERROR_CODES, type ErrorCode } from "@tikhub/shared";
import type { z } from "zod";
import { recordWebError } from "./web-errors";

export const responseStatuses: Record<ErrorCode, number> = {
  [ERROR_CODES.VIDEO_SPECIFICATION_WARNING]: 422,
  [ERROR_CODES.CANNOT_MODIFY_ADMIN]: 403,
  [ERROR_CODES.QUOTA_TIER_DEFAULT]: 409,
  [ERROR_CODES.QUOTA_TIER_IN_USE]: 409,
  [ERROR_CODES.STORAGE_NODE_IN_USE]: 409,
  [ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE]: 400,
  [ERROR_CODES.ACCOUNT_LIMIT_EXCEEDED]: 409,
  [ERROR_CODES.DAILY_PUBLISH_LIMIT_EXCEEDED]: 409,
  [ERROR_CODES.STORAGE_QUOTA_EXCEEDED]: 409,
  [ERROR_CODES.FILE_SIZE_LIMIT_EXCEEDED]: 413,
  [ERROR_CODES.SYNC_COOLDOWN_ACTIVE]: 429,
  [ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS]: 409,
  [ERROR_CODES.INVALID_SCHEDULE_TIME]: 400,
  [ERROR_CODES.SITE_SETTINGS_CONFLICT]: 409,
  [ERROR_CODES.PUBLISH_TARGET_CONFLICT]: 409,
  [ERROR_CODES.SCHEDULE_PRESET_REQUIRED]: 400,
  [ERROR_CODES.SCHEDULE_SLOT_UNAVAILABLE]: 400,
  [ERROR_CODES.SCHEDULE_DST_OVERLAP]: 400,
  [ERROR_CODES.INVALID_STATE_TRANSITION]: 400,
  [ERROR_CODES.AI_UPSTREAM_FAILED]: 502,
  [ERROR_CODES.OAUTH_FAILED]: 400,
  [ERROR_CODES.OAUTH_REVOCATION_PENDING]: 409,
  [ERROR_CODES.AI_SERVICE_DISABLED]: 503,
  [ERROR_CODES.STORAGE_CAPACITY_EXCEEDED]: 503,
  [ERROR_CODES.VIDEO_CONTAINER_INVALID]: 400,
  [ERROR_CODES.UPLOAD_REJECTED]: 400,
  [ERROR_CODES.UPLOAD_STALLED]: 408,
  [ERROR_CODES.STORAGE_NODE_UNAVAILABLE]: 503,
  [ERROR_CODES.UNAUTHORIZED]: 401,
  [ERROR_CODES.INVALID_SETUP_TOKEN]: 401,
  [ERROR_CODES.INVALID_PASSWORD]: 401,
  [ERROR_CODES.EMAIL_NOT_REGISTERED]: 404,
  [ERROR_CODES.EMAIL_ALREADY_REGISTERED]: 409,
  [ERROR_CODES.ADMIN_ALREADY_INITIALIZED]: 409,
  [ERROR_CODES.SYSTEM_NOT_INITIALIZED]: 409,
  [ERROR_CODES.USER_DISABLED]: 403,
  [ERROR_CODES.REGISTRATION_DISABLED]: 403,
  [ERROR_CODES.EMAIL_SERVICE_DISABLED]: 503,
  [ERROR_CODES.EXPORT_ROW_LIMIT_EXCEEDED]: 400,
  [ERROR_CODES.QUEUE_UNAVAILABLE]: 503,
  [ERROR_CODES.RATE_LIMIT_UNAVAILABLE]: 503,
  [ERROR_CODES.RATE_LIMITED]: 429,
  [ERROR_CODES.POLICY_CONSENT_REQUIRED]: 403,
  [ERROR_CODES.FORBIDDEN]: 403,
  [ERROR_CODES.NOT_FOUND]: 404,
  [ERROR_CODES.NAME_ALREADY_EXISTS]: 409,
  [ERROR_CODES.VALIDATION_ERROR]: 400,
  [ERROR_CODES.EMAIL_NOT_VERIFIED]: 403,
  [ERROR_CODES.INVALID_RESET_TOKEN]: 400,
  [ERROR_CODES.INTERNAL_ERROR]: 500,
};

const headers = { "Cache-Control": "private, no-store" };
type Details = Record<string, unknown>;
type ErrorLogger = { error: (context: object, message: string) => void };

export class ApiFailure extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Details,
  ) {
    super(message);
  }
}

export function itemError(error: unknown) {
  return error instanceof ApiFailure
    ? { code: error.code, message: error.message, details: error.details }
    : {
        code: ERROR_CODES.INTERNAL_ERROR,
        message: "An internal error occurred",
      };
}

export function attachmentDisposition(downloadName: string) {
  return `attachment; filename*=UTF-8''${encodeURIComponent(downloadName.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;
}

export function okJson<T>(
  data: T,
  status = 200,
  cacheControl = headers["Cache-Control"],
) {
  return Response.json(
    { ok: true, data },
    { status, headers: { "Cache-Control": cacheControl } },
  );
}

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

export async function parseJsonBody<T extends z.ZodType>(
  request: Request,
  schema: T,
): Promise<z.output<T>> {
  const body = await request.json().catch(() => undefined);
  if (
    body &&
    typeof body === "object" &&
    ("userId" in body || body.scope === "all") &&
    /^\/api\/(media|publish)(\/|$)/.test(new URL(request.url).pathname)
  )
    throw new ApiFailure(ERROR_CODES.FORBIDDEN, "Use the resource owner");
  const result = await schema.safeParseAsync(body);
  if (!result.success) {
    const { fieldErrors, formErrors } = result.error.flatten();
    throw new ApiFailure(
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
      {
        fieldErrors,
        formErrors,
      },
    );
  }
  return result.data;
}

export async function readBoundedBody(
  request: Request | Response,
  limit: number,
  invalid: () => Error,
) {
  if (!request.body || Number(request.headers.get("content-length")) > limit)
    throw invalid();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > limit) throw invalid();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}
