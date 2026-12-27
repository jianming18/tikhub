import { aiSettingsTestSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { testAiSettings } from "@/mocks/admin-settings";
import { mockAdminMutation } from "@/mocks/route";
import { adminRoute } from "@/server/admin/route";
import { testAi } from "@/server/admin/settings";
import { parseJsonBody } from "@/server/http";

const mockPOST = mockAdminMutation(aiSettingsTestSchema, testAiSettings);

export async function POST(request: Request) {
  return mockEnabled
    ? mockPOST(request)
    : adminRoute(request, async () =>
        testAi(await parseJsonBody(request, aiSettingsTestSchema)),
      );
}
