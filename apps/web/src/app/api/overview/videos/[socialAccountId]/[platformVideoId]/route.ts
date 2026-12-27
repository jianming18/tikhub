import { insightDatesSchema } from "@tikhub/shared";
import { insightRoute } from "@/server/insights/route";
import { getVideo } from "@/server/insights/videos";

export async function GET(
  request: Request,
  {
    params,
  }: { params: Promise<{ socialAccountId: string; platformVideoId: string }> },
) {
  const { socialAccountId, platformVideoId } = await params;
  return insightRoute(request, insightDatesSchema, (user, query) =>
    getVideo(user.id, socialAccountId, platformVideoId, query),
  );
}
