import { completeMedia } from "@/server/media";
import { userRoute } from "@/server/user-route";

export function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return userRoute(request, async (user) =>
    completeMedia(user.id, (await context.params).id),
  );
}
