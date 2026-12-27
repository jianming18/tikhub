import { socialAccounts } from "@tikhub/db";
import { mockEnabled } from "@/lib/config";
import { mockCreator } from "@/mocks/account-actions";
import { withMockSession } from "@/mocks/route";
import { creatorFor } from "@/server/publish-creator";
import { resourceOwner } from "@/server/resource-owner";
import { userRoute } from "@/server/user-route";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (mockEnabled) return withMockSession((actor) => mockCreator(actor, id));
  return userRoute(request, async (user) =>
    creatorFor(await resourceOwner(user.id, socialAccounts, id), id),
  );
}
