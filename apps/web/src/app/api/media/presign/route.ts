import { mediaPresignSchema } from "@tikhub/shared";
import { parseJsonBody } from "@/server/http";
import { reserveMedia } from "@/server/media";
import { userRoute } from "@/server/user-route";

export function POST(request: Request) {
  return userRoute(request, async (user) =>
    reserveMedia(user.id, await parseJsonBody(request, mediaPresignSchema)),
  );
}
