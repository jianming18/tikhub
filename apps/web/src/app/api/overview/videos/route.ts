import { videoQuerySchema } from "@tikhub/shared";
import { insightRoute } from "@/server/insights/route";
import { getVideos } from "@/server/insights/videos";

export function GET(request: Request) {
  return insightRoute(request, videoQuerySchema, (user, query) =>
    getVideos(user.id, query),
  );
}
