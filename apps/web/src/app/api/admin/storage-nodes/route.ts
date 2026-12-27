import { storageNodeInputSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { saveStorageNode } from "@/mocks/admin-storage";
import { getStorageNodes } from "@/mocks/client";
import { mockAdminMutation, mockAdminRole, mockGet } from "@/mocks/route";
import { adminRoute } from "@/server/admin/route";
import { listNodes, saveNode } from "@/server/admin/storage";
import { parseJsonBody } from "@/server/http";

const mockGET = mockGet(getStorageNodes, mockAdminRole);
export function GET(request: Request) {
  return mockEnabled ? mockGET() : adminRoute(request, () => listNodes());
}

const mockPOST = mockAdminMutation(storageNodeInputSchema, saveStorageNode);

export async function POST(request: Request) {
  return mockEnabled
    ? mockPOST(request)
    : adminRoute(request, async (admin) =>
        saveNode(
          await parseJsonBody(request, storageNodeInputSchema),
          undefined,
          admin.id,
        ),
      );
}
