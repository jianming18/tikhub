import { adminAlertTypeSchema, alertInputSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { mockSaveSubscription } from "@/mocks/admin-insights";
import { mockAdminRole, withMockSession } from "@/mocks/route";
import { saveAlertSubscription } from "@/server/admin/alerts";
import { adminRoute } from "@/server/admin/route";
import { handleApiError, parseJsonBody } from "@/server/http";
import { webLogger } from "@/server/log";
import { parseInput } from "@/server/user-route";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ alertType: string }> },
) {
  if (mockEnabled)
    return withMockSession(async (actor) => {
      const type = parseInput(adminAlertTypeSchema, (await params).alertType);
      return mockSaveSubscription(
        actor.userId,
        type,
        await parseJsonBody(request, alertInputSchema),
      );
    }, mockAdminRole).catch((error) => handleApiError(error, webLogger));
  return adminRoute(request, async (admin) => {
    const type = parseInput(adminAlertTypeSchema, (await params).alertType);
    return saveAlertSubscription(
      admin.id,
      type,
      await parseJsonBody(request, alertInputSchema),
    );
  });
}
