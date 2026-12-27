import { ERROR_CODES } from "@tikhub/shared";
import { adminRoute } from "@/server/admin/route";
import { getSettings } from "@/server/admin/settings";
import { responseStatuses } from "@/server/http";
import { recordWebError } from "@/server/web-errors";

export function GET(request: Request) {
  return adminRoute(request, async (actor) => {
    const settings = await getSettings(actor.id);
    if (settings.invalidGroups?.length) {
      const code = ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE;
      await recordWebError({
        page: "api",
        operation: "invalid-settings",
        code,
        status: responseStatuses[code],
      }).catch(() => console.error("Web log unavailable", code));
    }
    return settings;
  });
}
