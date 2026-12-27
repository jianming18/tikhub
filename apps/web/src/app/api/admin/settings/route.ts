import { ERROR_CODES } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { getAdminSettings } from "@/mocks/admin-settings";
import { mockAdminRole, mockGet } from "@/mocks/route";
import { adminRoute } from "@/server/admin/route";
import { getSettings } from "@/server/admin/settings";
import { responseStatuses } from "@/server/http";
import { recordWebError } from "@/server/web-errors";

const mockGET = mockGet(getAdminSettings, mockAdminRole);
export function GET(request: Request) {
  return mockEnabled
    ? mockGET()
    : adminRoute(request, async (actor) => {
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
