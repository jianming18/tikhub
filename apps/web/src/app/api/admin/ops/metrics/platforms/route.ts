import { cached } from "@tikhub/redis";
import { platformMetricsSchema, utcDay } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { getPlatformMetrics } from "@/mocks/client";
import { mockAdminRole, mockGet } from "@/mocks/route";
import { platformMetrics } from "@/server/admin/metrics";
import { adminRoute } from "@/server/admin/route";
import { getYouTubeWebhookMode } from "@/server/env";
import { webRedis } from "@/server/redis";

const mockGET = mockGet(getPlatformMetrics, mockAdminRole);
export function GET(request: Request) {
  return mockEnabled
    ? mockGET()
    : adminRoute(request, () =>
        cached(
          webRedis(),
          "admin",
          ["platforms", utcDay(), getYouTubeWebhookMode()],
          15,
          platformMetricsSchema,
          platformMetrics,
        ),
      );
}
