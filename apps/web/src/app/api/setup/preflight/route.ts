import { handleApiError } from "@/server/http";
import { webLogger } from "@/server/log";
import { setupPreflight } from "@/server/setup";

export async function GET(request: Request) {
  try {
    return await setupPreflight(request);
  } catch (error) {
    return handleApiError(error, webLogger);
  }
}
