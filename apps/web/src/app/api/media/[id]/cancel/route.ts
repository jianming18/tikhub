import { mockEnabled } from "@/lib/config";
import { deleteMedia as mockDelete } from "@/mocks/media-actions";
import { withMockSession } from "@/mocks/route";
import { okJson } from "@/server/http";
import { deleteMedia } from "@/server/media";
import { userRoute } from "@/server/user-route";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (mockEnabled)
    return withMockSession((actor) =>
      mockDelete(actor, id, { pendingOnly: true }),
    );
  return userRoute(request, async (user) => {
    await deleteMedia(user.id, id, { pendingOnly: true });
    return okJson(null, 202);
  });
}
