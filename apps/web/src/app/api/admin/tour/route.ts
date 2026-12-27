import { tourSchema, tourUploadSchema } from "@tikhub/shared";
import { adminRoute } from "@/server/admin/route";
import { parseJsonBody } from "@/server/http";
import { getTour, reserveTourFile, saveTour } from "@/server/tour";

export function GET(request: Request) {
  return adminRoute(request, getTour);
}
export function POST(request: Request) {
  return adminRoute(request, async () =>
    reserveTourFile(await parseJsonBody(request, tourUploadSchema)),
  );
}
export function PUT(request: Request) {
  return adminRoute(request, async (actor) =>
    saveTour(await parseJsonBody(request, tourSchema), actor.id),
  );
}
