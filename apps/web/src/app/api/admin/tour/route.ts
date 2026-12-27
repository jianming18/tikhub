import { tourSchema, tourUploadSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { mockAdminRole, mockGet, mockMutation } from "@/mocks/route";
import { getMockTour, reserveMockTour, saveMockTour } from "@/mocks/tour";
import { adminRoute } from "@/server/admin/route";
import { parseJsonBody } from "@/server/http";
import { getTour, reserveTourFile, saveTour } from "@/server/tour";

export function GET(request: Request) {
  return mockEnabled
    ? mockGet(() => ({ ok: true, data: getMockTour() }), mockAdminRole)()
    : adminRoute(request, getTour);
}
export function POST(request: Request) {
  return mockEnabled
    ? mockMutation(
        tourUploadSchema,
        (_, input) => ({ ok: true, data: reserveMockTour(input) }),
        undefined,
        mockAdminRole,
      )(request)
    : adminRoute(request, async () =>
        reserveTourFile(await parseJsonBody(request, tourUploadSchema)),
      );
}
export function PUT(request: Request) {
  return mockEnabled
    ? mockMutation(
        tourSchema,
        (_, input) => ({ ok: true, data: saveMockTour(input) }),
        undefined,
        mockAdminRole,
      )(request)
    : adminRoute(request, async (actor) =>
        saveTour(await parseJsonBody(request, tourSchema), actor.id),
      );
}
