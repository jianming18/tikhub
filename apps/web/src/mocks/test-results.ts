import type { ApiResponse } from "@tikhub/shared";
export function dataOf<T>(result: ApiResponse<T>) {
  if (!result.ok) throw new Error(result.error.code);
  return result.data;
}

export function codeOf<T>(result: ApiResponse<T>) {
  return result.ok ? undefined : result.error.code;
}
