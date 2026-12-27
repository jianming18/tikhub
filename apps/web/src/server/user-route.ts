import { ERROR_CODES, type ProfileUser, userRoleSchema } from "@tikhub/shared";
import type { z } from "zod";
import { requireUser } from "./auth-guard";
import { assertAuthOrigin } from "./auth-response";
import { ApiFailure, handleApiError, okJson } from "./http";
import { webLogger } from "./log";

export async function userRoute(
  request: Request,
  run: (user: ProfileUser) => unknown | Promise<unknown>,
  options?: { allowPendingConsent: true },
) {
  try {
    const user = await requireUser(request.headers, {
      authorize: async (_user, consentRequired) => {
        if (request.method !== "GET" && request.method !== "HEAD")
          await assertAuthOrigin(request);
        if (consentRequired && !options?.allowPendingConsent)
          throw new ApiFailure(
            ERROR_CODES.POLICY_CONSENT_REQUIRED,
            "Review the current policies",
          );
      },
    });
    const { pathname, searchParams } = new URL(request.url);
    if (
      user.role !== userRoleSchema.enum.admin &&
      /^\/api\/(media|publish)(\/|$)/.test(pathname) &&
      (searchParams.getAll("scope").includes("all") ||
        searchParams.has("userId") ||
        searchParams.has("ownerId"))
    )
      throw new ApiFailure(
        ERROR_CODES.FORBIDDEN,
        "Administrator access required",
      );
    const result = await run(user);
    return result instanceof Response ? result : okJson(result);
  } catch (error) {
    return handleApiError(error, webLogger);
  }
}

export function parseInput<T extends z.ZodType>(
  schema: T,
  input: unknown,
): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new ApiFailure(
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid request parameters",
    );
  return result.data;
}

export function queryInput<T extends z.ZodType>(
  request: Request,
  schema: T,
): z.output<T> {
  return parseInput(
    schema,
    Object.fromEntries(new URL(request.url).searchParams),
  );
}
