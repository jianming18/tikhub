import { mediaQuerySchema } from "@tikhub/shared";
import type { NextRequest } from "next/server";
import { mockEnabled } from "@/lib/config";
import { getMedia } from "@/mocks/client";
import { mockList } from "@/mocks/route";
import { listMedia } from "@/server/media-list";
import { queryInput, userRoute } from "@/server/user-route";

const mockGET = mockList(mediaQuerySchema, getMedia);

export function GET(request: NextRequest) {
  if (mockEnabled) return mockGET(request);
  return userRoute(request, (user) =>
    listMedia(user.id, queryInput(request, mediaQuerySchema)),
  );
}
