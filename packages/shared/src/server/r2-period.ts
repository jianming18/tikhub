import { z } from "zod";
import { retryAfterMs } from "./retry-after.js";

const timestamp = z.iso.datetime({ offset: true });
const pageSchema = z.object({
  success: z.literal(true),
  result_info: z.object({
    page: z.int().positive(),
    total_pages: z.int().positive(),
    total_count: z.int().nonnegative(),
  }),
  result: z.array(
    z.object({
      id: z.string().min(1),
      rate_plan: z.object({ id: z.string() }),
      state: z.string(),
      frequency: z.string(),
      current_period_start: z.unknown(),
      current_period_end: z.unknown(),
    }),
  ),
});
export type R2Period = { periodStart: Date; periodEnd: Date };
type ResponsePeriod =
  | { period: R2Period }
  | { error: "permission" | "period" | "rate" | "upstream"; retryMs?: number };

// Only the observed monthly R2 subscription is eligible. Never infer a new period from a previous duration.
export async function fetchR2Period(
  accountId: string,
  token: string,
  signal: AbortSignal,
  now = new Date(),
): Promise<ResponsePeriod> {
  if (!/^[a-f0-9]{32}$/.test(accountId)) return { error: "period" };
  const seen = new Set<string>();
  let period: R2Period | undefined;
  let total: number | undefined;
  try {
    for (let page = 1; page <= 20; page++) {
      const url = new URL(
        `https://api.cloudflare.com/client/v4/accounts/${accountId}/subscriptions`,
      );
      if (page > 1) url.searchParams.set("page", String(page));
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        redirect: "error",
        signal,
      });
      if (response.status === 401 || response.status === 403)
        return { error: "permission" };
      if (response.status === 429)
        return { error: "rate", retryMs: retryAfterMs(response, now) };
      if (!response.ok) return { error: "upstream" };
      const { result, result_info: info } = pageSchema.parse(
        await response.json(),
      );
      total ??= info.total_count;
      if (info.page !== page || info.total_count !== total)
        return { error: "period" };
      for (const row of result) {
        if (seen.has(row.id)) return { error: "period" };
        seen.add(row.id);
        if (
          row.rate_plan.id !== "r2_paid" ||
          row.state !== "Paid" ||
          row.frequency !== "monthly"
        )
          continue;
        const start = new Date(timestamp.parse(row.current_period_start));
        const end = new Date(timestamp.parse(row.current_period_end));
        if (start > now || end <= now) continue;
        if (period || end.getTime() - start.getTime() > 32 * 86400000)
          return { error: "period" };
        period = { periodStart: start, periodEnd: end };
      }
      if (page === info.total_pages)
        return seen.size === total && period ? { period } : { error: "period" };
    }
    return { error: "period" };
  } catch {
    return { error: "upstream" };
  }
}
