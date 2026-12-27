import { storageMetricsQuerySchema } from "@tikhub/shared";
import { mockStorageMetrics } from "@/mocks/admin-insights";
import { storageMetrics } from "@/server/admin/metrics";
import { insightRoute } from "@/server/insights/route";

export function GET(request: Request) {
  return insightRoute(
    request,
    storageMetricsQuerySchema,
    (_admin, query) => storageMetrics(query),
    (_actor, query) => mockStorageMetrics(query),
    true,
  );
}
