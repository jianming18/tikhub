import { adminAlertTypeSchema, alertInputSchema } from "@tikhub/shared";
import { saveAlertSubscription } from "@/server/admin/alerts";
import { adminRoute } from "@/server/admin/route";
import { parseJsonBody } from "@/server/http";
import { parseInput } from "@/server/user-route";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ alertType: string }> },
) {
  return adminRoute(request, async (admin) => {
    const type = parseInput(adminAlertTypeSchema, (await params).alertType);
    return saveAlertSubscription(
      admin.id,
      type,
      await parseJsonBody(request, alertInputSchema),
    );
  });
}
