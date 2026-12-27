import { mediaDownloadQuerySchema } from "@tikhub/shared";
import type { NextRequest } from "next/server";
import { mockEnabled } from "@/lib/config";
import { previewMedia as mockPreview } from "@/mocks/media-actions";
import { mockList } from "@/mocks/route";
import { previewMedia } from "@/server/media";
import { queryInput, userRoute } from "@/server/user-route";

export function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (mockEnabled)
    return mockList(mediaDownloadQuerySchema, async (actor) =>
      mockPreview(actor, (await params).id),
    )(request);
  return userRoute(request, async (user) =>
    previewMedia(
      user.id,
      (await params).id,
      !!queryInput(request, mediaDownloadQuerySchema).attachment,
    ),
  );
}
