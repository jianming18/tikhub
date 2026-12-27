import { isInitialized } from "@/server/database";
import { handleApiError, okJson } from "@/server/http";
import { webLogger } from "@/server/log";
import { cleanupSetupToken } from "@/server/setup-token";

export async function GET() {
  try {
    const initialized = await isInitialized();
    // The health check also recovers a crash between commit and file removal.
    if (initialized) cleanupSetupToken();
    return okJson({ initialized });
  } catch (error) {
    return handleApiError(error, webLogger);
  }
}
