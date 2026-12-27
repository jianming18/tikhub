import { mockEnabled } from "@/lib/config";
import { completeMedia } from "@/mocks/media-actions";
import { withMockSession } from "@/mocks/route";
import { completeMedia as realPOST } from "@/server/media";
import { userRoute } from "@/server/user-route";

async function mockPOST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return withMockSession((actor) => completeMedia(actor, id));
}

export function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (mockEnabled) return mockPOST(request, context);
  return userRoute(request, async (user) =>
    realPOST(user.id, (await context.params).id),
  );
}
