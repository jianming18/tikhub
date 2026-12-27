import { ERROR_CODES } from "@tikhub/shared";
import { ApiFailure } from "@/server/http";

let windowEnds = 0;
const counts = new Map<string, number>();
export function checkMockBudget(owner: string, cost: number) {
  const now = Date.now();
  if (now >= windowEnds) {
    counts.clear();
    windowEnds = now + 60000;
  }
  const current = counts.get(owner) ?? 0;
  const total = counts.get("") ?? 0;
  if (current + cost > 100 || total + cost > 600)
    throw new ApiFailure(ERROR_CODES.RATE_LIMITED, "Too many requests");
  counts.set(owner, current + cost);
  counts.set("", total + cost);
}
