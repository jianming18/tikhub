import { ApiFailure, ERROR_CODES } from "@tikhub/shared";

export function found<T>(row: T | undefined): T {
  if (!row) throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Resource not found");
  return row;
}
