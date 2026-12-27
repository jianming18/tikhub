import { adminRoute } from "@/server/admin/route";
import { deliverTourFile } from "@/server/tour-delivery";

type Context = { params: Promise<{ id: string }> };
export async function GET(req: Request, context: Context) {
  const { id } = await context.params;
  return adminRoute(req, () => deliverTourFile(req, id, true));
}
