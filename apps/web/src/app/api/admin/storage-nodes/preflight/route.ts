import { storagePreflightSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { mockStoragePreflight } from "@/mocks/admin-storage";
import { mockAdminMutation } from "@/mocks/route";
import { inspectR2 } from "@/server/admin/r2-preflight";
import { adminRoute } from "@/server/admin/route";
import { parseJsonBody } from "@/server/http";

const mockPOST = mockAdminMutation(
  storagePreflightSchema,
  mockStoragePreflight,
);
export function POST(request: Request) {
  return mockEnabled
    ? mockPOST(request)
    : adminRoute(request, async () =>
        inspectR2(await parseJsonBody(request, storagePreflightSchema)),
      );
}
