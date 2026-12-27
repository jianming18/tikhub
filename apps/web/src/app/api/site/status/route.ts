import { activeSiteStatus } from "@tikhub/shared";
import { handleApiError, okJson } from "@/server/http";
import { webLogger } from "@/server/log";
import { readSiteAvailability } from "@/server/site-availability";

export async function GET() {
  try {
    return okJson(
      activeSiteStatus(await readSiteAvailability()),
      200,
      "no-store",
    );
  } catch (error) {
    return handleApiError(error, webLogger);
  }
}
