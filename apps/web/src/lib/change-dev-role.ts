"use server";

import {
  type ApiResponse,
  ERROR_CODES,
  type UserRole,
  userRoleSchema,
} from "@tikhub/shared";
import { cookies } from "next/headers";
import { mockEnabled } from "./config";
import {
  devRoleCookie,
  mockSessionCookie,
  mockSignedOutCookie,
} from "./dev-session-server";

export async function changeDevRole(
  input: UserRole,
): Promise<ApiResponse<UserRole>> {
  if (!mockEnabled) {
    return {
      ok: false,
      error: {
        code: ERROR_CODES.FORBIDDEN,
        message: "Mock session is unavailable",
      },
    };
  }
  const role = userRoleSchema.safeParse(input);
  if (!role.success) {
    return {
      ok: false,
      error: { code: ERROR_CODES.VALIDATION_ERROR, message: "Invalid role" },
    };
  }
  const jar = await cookies();
  jar.delete(mockSessionCookie);
  jar.delete(mockSignedOutCookie);
  jar.set(devRoleCookie, role.data, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return { ok: true, data: role.data };
}
