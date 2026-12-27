import { profileUpdateSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { getMockAuth } from "@/mocks/auth";
import { getProfile } from "@/mocks/client";
import { mockGet, mockMutation } from "@/mocks/route";
import { parseJsonBody } from "@/server/http";
import { getProfile as readProfile, updateProfile } from "@/server/settings";
import { userRoute } from "@/server/user-route";

const mockProfile = mockGet(getProfile);
const mockUpdate = mockMutation(profileUpdateSchema, (actor, input) => {
  const result = getMockAuth().updateProfile(actor.userId, input);
  return result.ok ? getProfile(actor) : result;
});

export function GET(request: Request) {
  return mockEnabled
    ? mockProfile()
    : userRoute(request, ({ id }) => readProfile(id));
}

export function PATCH(request: Request) {
  if (mockEnabled) return mockUpdate(request);
  return userRoute(request, async ({ id }) => {
    const input = await parseJsonBody(request, profileUpdateSchema);
    return updateProfile(id, input);
  });
}
