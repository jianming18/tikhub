import { syncAccount } from "@/server/accounts";
import { userRoute } from "@/server/user-route";

export function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return userRoute(request, async (user) =>
    syncAccount(user.id, (await context.params).id),
  );
}
