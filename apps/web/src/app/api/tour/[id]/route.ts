import { handleApiError } from "@/server/http";
import { webLogger } from "@/server/log";
import { deliverTourFile } from "@/server/tour-delivery";
export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    return await deliverTourFile(req, (await ctx.params).id);
  } catch (error) {
    return handleApiError(error, webLogger);
  }
}
