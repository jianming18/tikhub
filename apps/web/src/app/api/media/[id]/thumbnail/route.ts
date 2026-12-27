import { ERROR_CODES } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { uploadMockThumbnail } from "@/mocks/media-thumbnails";
import { withMockSession } from "@/mocks/route";
import { errorJson } from "@/server/http";
import { userRoute } from "@/server/user-route";

export function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!mockEnabled)
    return userRoute(request, () =>
      errorJson(ERROR_CODES.NOT_FOUND, "Resource not found"),
    );
  return withMockSession(async ({ userId }) =>
    uploadMockThumbnail(userId, (await params).id, request),
  );
}
