import { z } from "zod";
import { mockAnalyticsAccounts } from "@/mocks/overview-insights";
import { insightRoute } from "@/server/insights/route";
import { getAnalyticsAccounts } from "@/server/insights/scope";
export function GET(request: Request) {
  return insightRoute(
    request,
    z.object({}),
    getAnalyticsAccounts,
    mockAnalyticsAccounts,
    true,
  );
}
