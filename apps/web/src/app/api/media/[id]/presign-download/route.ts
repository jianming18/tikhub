import { mediaDownloadQuerySchema } from "@tikhub/shared";
import type { NextRequest } from "next/server";
import { previewMedia } from "@/server/media";
import { queryInput, userRoute } from "@/server/user-route";

export function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return userRoute(request, async (user) =>
    previewMedia(
      user.id,
      (await params).id,
      !!queryInput(request, mediaDownloadQuerySchema).attachment,
    ),
  );
}
