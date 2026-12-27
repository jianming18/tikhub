import { storageNodeInputSchema } from "@tikhub/shared";
import { adminRoute } from "@/server/admin/route";
import { listNodes, saveNode } from "@/server/admin/storage";
import { parseJsonBody } from "@/server/http";

export function GET(request: Request) {
  return adminRoute(request, () => listNodes());
}

export async function POST(request: Request) {
  return adminRoute(request, async (admin) =>
    saveNode(
      await parseJsonBody(request, storageNodeInputSchema),
      undefined,
      admin.id,
    ),
  );
}
