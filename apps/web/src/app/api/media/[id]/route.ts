import { mockEnabled } from "@/lib/config";
import { mockMediaListEntry } from "@/mocks/client";
import {
  deleteMedia as mockDelete,
  getMediaFile as mockGet,
} from "@/mocks/media-actions";
import { withMockSession } from "@/mocks/route";
import { ok } from "@/mocks/workspace";
import { okJson } from "@/server/http";
import { deleteMedia } from "@/server/media";
import { getMediaFile } from "@/server/media-list";
import { userRoute } from "@/server/user-route";

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Context) {
  if (mockEnabled)
    return withMockSession(async (actor) => {
      const result = mockGet(actor, (await params).id);
      return result.ok ? ok(mockMediaListEntry(actor, result.data)) : result;
    });
  return userRoute(request, async (user) =>
    getMediaFile(user.id, (await params).id),
  );
}

export function DELETE(request: Request, { params }: Context) {
  if (mockEnabled)
    return withMockSession(async (actor) =>
      mockDelete(actor, (await params).id),
    );
  return userRoute(request, async (user) => {
    const completed = await deleteMedia(user.id, (await params).id);
    return okJson(null, completed ? 200 : 202);
  });
}
