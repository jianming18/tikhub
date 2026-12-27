import { ERROR_CODES } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { getDevSession } from "@/lib/dev-session-server";
import { mockAdminRole, withMockSession } from "@/mocks/route";
import { putMockTour } from "@/mocks/tour";
import { adminRoute } from "@/server/admin/route";
import { errorJson, handleApiError } from "@/server/http";
import { webLogger } from "@/server/log";
import { deliverTourFile } from "@/server/tour-delivery";

type Context = { params: Promise<{ id: string }> };
export async function GET(req: Request, context: Context) {
  const { id } = await context.params;
  if (!mockEnabled)
    return adminRoute(req, () => deliverTourFile(req, id, true));
  try {
    if ((await getDevSession())?.role !== mockAdminRole)
      return errorJson(ERROR_CODES.FORBIDDEN, "Administrator required");
    return await deliverTourFile(req, id, true);
  } catch (error) {
    return handleApiError(error, webLogger);
  }
}
export async function PUT(req: Request, context: Context) {
  const { id } = await context.params;
  return withMockSession(
    async () => ({ ok: true, data: await putMockTour(id, req) }),
    mockAdminRole,
  );
}
