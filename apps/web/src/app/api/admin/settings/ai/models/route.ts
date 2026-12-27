import { aiSettingsTestSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { mockAiModels } from "@/mocks/admin-settings";
import { mockAdminMutation } from "@/mocks/route";
import { adminRoute } from "@/server/admin/route";
import { listAiModels } from "@/server/admin/settings";
import { parseJsonBody } from "@/server/http";

const mockPOST = mockAdminMutation(aiSettingsTestSchema, mockAiModels);

export async function POST(request: Request) {
  return mockEnabled
    ? mockPOST(request)
    : adminRoute(request, async () =>
        listAiModels(await parseJsonBody(request, aiSettingsTestSchema)),
      );
}
