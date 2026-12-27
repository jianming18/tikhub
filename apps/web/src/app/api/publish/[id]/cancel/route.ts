import { mockEnabled } from "@/lib/config";
import { cancelPublication } from "@/mocks/publish-actions";
import { withMockSession } from "@/mocks/route";
import { changePublication as realPOST } from "@/server/publishing";
import { userRoute } from "@/server/user-route";

async function mockPOST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return withMockSession((actor) => cancelPublication(actor, id));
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
