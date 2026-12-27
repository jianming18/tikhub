import { mockEnabled } from "@/lib/config";
import { mockPublic } from "@/mocks/auth-route";
import { handleApiError } from "@/server/http";
import { webLogger } from "@/server/log";
import { setupPreflight } from "@/server/setup";
import { readSetupToken } from "@/server/setup-token";

export async function GET(request: Request) {
  if (mockEnabled)
    return mockPublic(
      (auth) => auth.preflight(readSetupToken(request) ?? ""),
      request,
    );
  try {
    return await setupPreflight(request);
  } catch (error) {
    return handleApiError(error, webLogger);
  }
}
