import { smtpTestInputSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { testSmtpSettings } from "@/mocks/admin-settings";
import { mockAdminMutation } from "@/mocks/route";
import { adminRoute } from "@/server/admin/route";
import { testSmtp } from "@/server/admin/settings";
import { parseJsonBody } from "@/server/http";

const mockPOST = mockAdminMutation(smtpTestInputSchema, testSmtpSettings);

export async function POST(request: Request) {
  return mockEnabled
    ? mockPOST(request)
    : adminRoute(request, async () =>
        testSmtp(await parseJsonBody(request, smtpTestInputSchema)),
      );
}
