import { passwordChangeSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { getMockAuth } from "@/mocks/auth";
import { mockMutation } from "@/mocks/route";
import { parseJsonBody } from "@/server/http";
import { limitAuthAttempt, limitAuthRequest } from "@/server/rate-limit";
import { changePassword } from "@/server/settings";
import { userRoute } from "@/server/user-route";

const mockPOST = mockMutation(passwordChangeSchema, (actor, input) =>
  getMockAuth().changePassword(actor.userId, input),
);

export function POST(request: Request) {
  if (mockEnabled) return mockPOST(request);
  return userRoute(request, async ({ id }) => {
    const input = await parseJsonBody(request, passwordChangeSchema);
    await limitAuthRequest(request, "password");
    await limitAuthAttempt("password", id);
    return changePassword(id, input);
  });
}
