import {
  type ApiResponse,
  apiResponseSchema,
  ERROR_CODES,
  type ErrorCode,
} from "@tikhub/shared";
import type { z } from "zod";
import {
  classifyFetchError,
  isClientErrorReportPath,
  reportClientError,
} from "./client-errors";

export function fallbackErrorCode(status: number): ErrorCode {
  if (status === 429) return ERROR_CODES.RATE_LIMITED;
  if (status === 401) return ERROR_CODES.UNAUTHORIZED;
  if (status === 403) return ERROR_CODES.FORBIDDEN;
  if (status === 404) return ERROR_CODES.NOT_FOUND;
  return ERROR_CODES.INTERNAL_ERROR;
}

export async function fetchApi<T extends z.ZodType>(
  path: string,
  schema: T,
  options?: RequestInit,
) {
  let response: Response;
  try {
    response = await fetch(path, { cache: "no-store", ...options });
  } catch (error) {
    if (!options?.signal?.aborted && !isClientErrorReportPath(path)) {
      const code = classifyFetchError(error);
      if (code) reportClientError(code);
    }
    throw error;
  }
  const payload: unknown = await response.json().catch(() => undefined);
  const parsed = apiResponseSchema(schema).safeParse(payload);
  if (!parsed.success || (!response.ok && parsed.data.ok)) {
    if (!isClientErrorReportPath(path)) {
      reportClientError("INVALID_RESPONSE");
    }
    return {
      ok: false,
      error: {
        code: fallbackErrorCode(response.status),
        message: response.statusText || "Unexpected response format",
      },
    } satisfies ApiResponse<z.output<T>>;
  }
  return parsed.data as ApiResponse<z.output<T>>;
}

export function jsonPost(
  data: unknown,
  headers?: Record<string, string>,
): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(data),
  };
}
