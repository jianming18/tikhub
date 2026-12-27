import { okJson } from "@/server/http";
import { deleteMedia } from "@/server/media";
import { getMediaFile } from "@/server/media-list";
import { userRoute } from "@/server/user-route";

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Context) {
  return userRoute(request, async (user) =>
    getMediaFile(user.id, (await params).id),
  );
}

export function DELETE(request: Request, { params }: Context) {
  return userRoute(request, async (user) => {
    const completed = await deleteMedia(user.id, (await params).id);
    return okJson(null, completed ? 200 : 202);
  });
}
