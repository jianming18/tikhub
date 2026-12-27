import { type ApiError, type ApiResponse, ERROR_CODES } from "@tikhub/shared";
import { cookies } from "next/headers";
import type { z } from "zod";
import { mockEnabled } from "@/lib/config";
import {
  devRoleCookie,
  mockSessionCookie,
  mockSignedOutCookie,
} from "@/lib/dev-session-server";
import { getMockAuth } from "./auth";
import { mockJson } from "./route";

type MockAuth = ReturnType<typeof getMockAuth>;

const unavailable: ApiError = {
  ok: false,
  error: { code: ERROR_CODES.NOT_FOUND, message: "Resource not found" },
};
const rateLimited: ApiError = {
  ok: false,
  error: { code: ERROR_CODES.RATE_LIMITED, message: "Too many requests" },
};

function allowAttempt(auth: MockAuth, request: Request) {
  const key = `${new URL(request.url).pathname}:${request.headers.get("x-forwarded-for") ?? "local"}`;
  return auth.allowAttempt(key);
}

export function mockPublic<T>(
  run: (auth: MockAuth) => ApiResponse<T>,
  request?: Request,
) {
  if (!mockEnabled) return mockJson(unavailable);
  const auth = getMockAuth();
  return mockJson(
    request && !allowAttempt(auth, request) ? rateLimited : run(auth),
  );
}

export function authPost<Input, Output>(
  schema: z.ZodType<Input>,
  run: (auth: MockAuth, input: Input, request: Request) => ApiResponse<Output>,
  options: {
    check?: (auth: MockAuth, request: Request) => ApiError | undefined;
    message?: "signedIn" | "registered" | "resetRequested" | "adminCreated";
    session?: boolean;
    status?: number;
  } = {},
) {
  return async (request: Request) => {
    if (!mockEnabled) return mockJson(unavailable);
    const auth = getMockAuth();
    if (!allowAttempt(auth, request)) return mockJson(rateLimited);
    const blocked = options.check?.(auth, request);
    if (blocked) return mockJson(blocked);
    const input = schema.safeParse(await request.json().catch(() => undefined));
    if (!input.success) {
      return mockJson({
        ok: false,
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: "Invalid form submission",
        },
      });
    }
    const result = run(auth, input.data, request);
    if (!result.ok) return mockJson(result);
    if (options.session && typeof result.data === "string") {
      const jar = await cookies();
      jar.delete(devRoleCookie);
      jar.delete(mockSignedOutCookie);
      jar.set(mockSessionCookie, result.data, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 8 * 60 * 60,
      });
    }
    return options.message
      ? mockJson(
          { ok: true, data: { message: options.message } },
          options.status,
        )
      : mockJson(result, options.status);
  };
}
