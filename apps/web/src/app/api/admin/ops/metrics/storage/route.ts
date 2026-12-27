import { storageMetricsQuerySchema } from "@tikhub/shared";
import { storageMetrics } from "@/server/admin/metrics";
import { insightRoute } from "@/server/insights/route";

export function GET(request: Request) {
  return insightRoute(
    request,
    storageMetricsQuerySchema,
    (_admin, query) => storageMetrics(query),
    true,
  );
}
