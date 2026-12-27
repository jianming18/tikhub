import { mediaQuerySchema } from "@tikhub/shared";
import type { NextRequest } from "next/server";
import { listMedia } from "@/server/media-list";
import { queryInput, userRoute } from "@/server/user-route";

export function GET(request: NextRequest) {
  return userRoute(request, (user) =>
    listMedia(user.id, queryInput(request, mediaQuerySchema)),
  );
}
