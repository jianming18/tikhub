import { socialAccounts } from "@tikhub/db";
import { creatorFor } from "@/server/publish-creator";
import { resourceOwner } from "@/server/resource-owner";
import { userRoute } from "@/server/user-route";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return userRoute(request, async (user) =>
    creatorFor(await resourceOwner(user.id, socialAccounts, id), id),
  );
}
