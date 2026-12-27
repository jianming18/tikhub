import { adminRoute } from "@/server/admin/route";
import { checkNode } from "@/server/admin/storage";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return adminRoute(request, async () => checkNode(id));
}
