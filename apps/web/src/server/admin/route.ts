import { ERROR_CODES, type ProfileUser } from "@tikhub/shared";
import { requireAdmin } from "../auth-guard";
import { assertAuthOrigin } from "../auth-response";
import { ApiFailure, handleApiError, okJson } from "../http";
import { webLogger } from "../log";

export async function adminRoute(
  request: Request,
  run: (admin: ProfileUser) => unknown | Promise<unknown>,
) {
  try {
    const admin = await requireAdmin(request.headers);
    if (request.method !== "GET") await assertAuthOrigin(request);
    const result = await run(admin);
    return result instanceof Response ? result : okJson(result);
  } catch (error) {
    return handleApiError(error, webLogger);
  }
}

export function found<T>(row: T | undefined): T {
  if (!row) throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Resource not found");
  return row;
}
