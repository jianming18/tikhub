import { activeSiteStatus } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { mockSiteAvailability } from "@/mocks/site-availability";
import { handleApiError, okJson } from "@/server/http";
import { webLogger } from "@/server/log";
import { readSiteAvailability } from "@/server/site-availability";

export async function GET() {
  try {
    const config = mockEnabled
      ? mockSiteAvailability()
      : await readSiteAvailability();
    return okJson(activeSiteStatus(config), 200, "no-store");
  } catch (error) {
    return handleApiError(error, webLogger);
  }
}
