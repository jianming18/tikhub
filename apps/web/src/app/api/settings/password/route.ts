import { passwordChangeSchema } from "@tikhub/shared";
import { parseJsonBody } from "@/server/http";
import { limitAuthAttempt, limitAuthRequest } from "@/server/rate-limit";
import { changePassword } from "@/server/settings";
import { userRoute } from "@/server/user-route";

export function POST(request: Request) {
  return userRoute(request, async ({ id }) => {
    const input = await parseJsonBody(request, passwordChangeSchema);
    await limitAuthRequest(request, "password");
    await limitAuthAttempt("password", id);
    return changePassword(id, input);
  });
}
