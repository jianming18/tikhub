import {
  type authSuccessSchema,
  ERROR_CODES,
  errorCodeSchema,
} from "@tikhub/shared";
import { z } from "zod";
import { getAuth } from "./auth";
import { ApiFailure, okJson } from "./http";
import { authOrigin } from "./site";

const upstreamErrorSchema = z.object({ code: z.string() });
type SuccessMessage = z.infer<typeof authSuccessSchema>["message"];

export async function assertAuthOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (
    request.headers.get("sec-fetch-site") === "cross-site" ||
    (origin && origin !== (await authOrigin(request.headers)))
  ) {
    throw new ApiFailure(
      ERROR_CODES.FORBIDDEN,
      "Request origin is not allowed",
    );
  }
}

export async function runAuthPost(
  request: Request,
  endpoint: string,
  body: object,
  requireEmailVerification = false,
) {
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  headers.set("content-type", "application/json");
  const baseURL = await authOrigin(headers);
  const url = new URL(`/api/auth/${endpoint}`, baseURL);
  return getAuth(requireEmailVerification, baseURL).handler(
    new Request(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }),
  );
}

export async function readAuthError(response: Response) {
  const parsed = upstreamErrorSchema.safeParse(
    await response.json().catch(() => undefined),
  );
  return parsed.success ? parsed.data.code : undefined;
}

export function authFailure(code: string | undefined) {
  const stable = errorCodeSchema.safeParse(code);
  if (stable.success)
    return new ApiFailure(stable.data, "Authentication request was rejected");
  switch (code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return new ApiFailure(
        ERROR_CODES.INVALID_PASSWORD,
        "Password is incorrect",
      );
    case "INVALID_TOKEN":
    case "TOKEN_EXPIRED":
      return new ApiFailure(
        ERROR_CODES.INVALID_RESET_TOKEN,
        "Reset link is invalid or expired",
      );
    case "INVALID_ORIGIN":
    case "MISSING_OR_NULL_ORIGIN":
    case "CROSS_SITE_NAVIGATION_LOGIN_BLOCKED":
      return new ApiFailure(
        ERROR_CODES.FORBIDDEN,
        "Request origin is not allowed",
      );
    default:
      return new ApiFailure(
        ERROR_CODES.INTERNAL_ERROR,
        "Authentication request failed",
      );
  }
}

export function authSuccess(
  message: SuccessMessage,
  upstream?: Response,
  status = 200,
) {
  const response = okJson({ message }, status);
  for (const cookie of upstream?.headers.getSetCookie() ?? []) {
    response.headers.append("Set-Cookie", cookie);
  }
  return response;
}
