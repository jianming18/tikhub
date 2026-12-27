import { ERROR_CODES } from "@tikhub/shared";
import { ApiFailure } from "./http";
export function requireUser(headers: Headers) {
  const id = headers.get("x-test-user");
  if (!id)
    throw new ApiFailure(ERROR_CODES.UNAUTHORIZED, "A session is required");
  return { id };
}
