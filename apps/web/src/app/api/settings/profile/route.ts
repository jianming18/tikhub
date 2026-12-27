import { profileUpdateSchema } from "@tikhub/shared";
import { parseJsonBody } from "@/server/http";
import { getProfile, updateProfile } from "@/server/settings";
import { userRoute } from "@/server/user-route";

export function GET(request: Request) {
  return userRoute(request, ({ id }) => getProfile(id));
}

export function PATCH(request: Request) {
  return userRoute(request, async ({ id }) => {
    const input = await parseJsonBody(request, profileUpdateSchema);
    return updateProfile(id, input);
  });
}
