import { trendQuerySchema } from "@tikhub/shared";
import { mockTrends } from "@/mocks/overview-insights";
import { insightRoute } from "@/server/insights/route";
import { getTrends } from "@/server/insights/trends";

export function GET(request: Request) {
  return insightRoute(
    request,
    trendQuerySchema,
    (user, query) => getTrends(user.id, query),
    mockTrends,
  );
}
