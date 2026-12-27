import { platformCheckSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { checkMockPlatform } from "@/mocks/admin-settings";
import { mockAdminMutation } from "@/mocks/route";
import { adminRoute } from "@/server/admin/route";
import { parseJsonBody } from "@/server/http";
import { checkSavedPlatform } from "@/server/oauth";

const mockPOST = mockAdminMutation(platformCheckSchema, checkMockPlatform);

export async function POST(request: Request) {
  return mockEnabled
    ? mockPOST(request)
    : adminRoute(request, async () =>
        checkSavedPlatform(
          (await parseJsonBody(request, platformCheckSchema)).platform,
        ),
      );
}
