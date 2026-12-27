import { quotaTierInputSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { saveQuotaTier } from "@/mocks/admin-users";
import { getQuotaTiers } from "@/mocks/client";
import { mockAdminMutation, mockAdminRole, mockGet } from "@/mocks/route";
import { adminRoute } from "@/server/admin/route";
import { listTiers, saveTier } from "@/server/admin/users";
import { parseJsonBody } from "@/server/http";

const mockGET = mockGet(getQuotaTiers, mockAdminRole);
export function GET(request: Request) {
  return mockEnabled ? mockGET() : adminRoute(request, () => listTiers());
}

const mockPOST = mockAdminMutation(quotaTierInputSchema, saveQuotaTier);

export async function POST(request: Request) {
  return mockEnabled
    ? mockPOST(request)
    : adminRoute(request, async (admin) =>
        saveTier(
          await parseJsonBody(request, quotaTierInputSchema),
          undefined,
          admin.id,
        ),
      );
}
