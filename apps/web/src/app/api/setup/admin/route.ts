import { handleApiError } from "@/server/http";
import { webLogger } from "@/server/log";
import { setupAdmin } from "@/server/setup";

export async function POST(request: Request) {
  try {
    return await setupAdmin(request);
  } catch (error) {
    return handleApiError(error, webLogger);
  }
}
