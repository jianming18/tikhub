import { changePublication } from "@/server/publishing";
import { userRoute } from "@/server/user-route";

export function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return userRoute(request, async (user) =>
    changePublication(user.id, (await context.params).id),
  );
}
