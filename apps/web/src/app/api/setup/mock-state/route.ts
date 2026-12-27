import { authFlagsSchema } from "@tikhub/shared";
import { authPost } from "@/mocks/auth-route";

export const POST = authPost(authFlagsSchema, (auth, input) => ({
  ok: true,
  data: auth.changeFlags(input),
}));
