import { mediaPresignSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { reserveMedia as reserveMockMedia } from "@/mocks/media-actions";
import { mockMutation } from "@/mocks/route";
import { parseJsonBody } from "@/server/http";
import { reserveMedia } from "@/server/media";
import { userRoute } from "@/server/user-route";

export function POST(request: Request) {
  if (mockEnabled)
    return mockMutation(mediaPresignSchema, (actor, input) =>
      reserveMockMedia(actor, input, new URL(request.url).origin),
    )(request);
  return userRoute(request, async (user) =>
    reserveMedia(user.id, await parseJsonBody(request, mediaPresignSchema)),
  );
}
