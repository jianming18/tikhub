import type { Authorize } from "@tikhub/auth";
import { ERROR_CODES, userRoleSchema } from "@tikhub/shared";
import { headers } from "next/headers";
import { cache } from "react";
import { authRuntime } from "./auth-runtime";
import { ApiFailure } from "./http";

export const readCurrentSession = cache(async () =>
  authRuntime.readSession(await headers()),
);

export async function getSessionUser(
  requestHeaders?: Headers,
  authorize?: Authorize,
) {
  const session = requestHeaders
    ? await authRuntime.readSession(requestHeaders, authorize)
    : await readCurrentSession();
  return session?.user ?? null;
}

export async function requireUser(
  requestHeaders?: Headers,
  options?: { authorize: Authorize },
) {
  const session = requestHeaders
    ? await authRuntime.readSession(requestHeaders, options?.authorize)
    : await readCurrentSession();
  if (!session)
    throw new ApiFailure(ERROR_CODES.UNAUTHORIZED, "A session is required");
  return session.user;
}

export async function requireAdmin(requestHeaders?: Headers) {
  const user = await requireUser(requestHeaders);
  if (user.role !== userRoleSchema.enum.admin) {
    throw new ApiFailure(
      ERROR_CODES.FORBIDDEN,
      "Administrator access required",
    );
  }
  return user;
}
