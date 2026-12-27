import { setupAdminSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { authPost } from "@/mocks/auth-route";
import { handleApiError } from "@/server/http";
import { webLogger } from "@/server/log";
import { setupAdmin } from "@/server/setup";
import { readSetupToken } from "@/server/setup-token";

const mockAdmin = authPost(
  setupAdminSchema,
  (auth, input, request) =>
    auth.initialize(readSetupToken(request) ?? "", input),
  {
    check: (auth, request) => auth.checkSetup(readSetupToken(request) ?? ""),
    message: "adminCreated",
    session: true,
    status: 201,
  },
);

export async function POST(request: Request) {
  if (mockEnabled) return mockAdmin(request);
  try {
    return await setupAdmin(request);
  } catch (error) {
    return handleApiError(error, webLogger);
  }
}
