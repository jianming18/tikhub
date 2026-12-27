import { okJson } from "@/server/http";
import { deleteMedia } from "@/server/media";
import { userRoute } from "@/server/user-route";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return userRoute(request, async (user) => {
    await deleteMedia(user.id, id, { pendingOnly: true });
    return okJson(null, 202);
  });
}
