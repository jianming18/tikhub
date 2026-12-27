import { cached } from "@tikhub/redis";
import { platformMetricsSchema, utcDay } from "@tikhub/shared";
import { platformMetrics } from "@/server/admin/metrics";
import { adminRoute } from "@/server/admin/route";
import { getYouTubeWebhookMode } from "@/server/env";
import { webRedis } from "@/server/redis";

export function GET(request: Request) {
  return adminRoute(request, () =>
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
