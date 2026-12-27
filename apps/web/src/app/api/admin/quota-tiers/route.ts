import { quotaTierInputSchema } from "@tikhub/shared";
import { adminRoute } from "@/server/admin/route";
import { listTiers, saveTier } from "@/server/admin/users";
import { parseJsonBody } from "@/server/http";

export function GET(request: Request) {
  return adminRoute(request, () => listTiers());
}

export async function POST(request: Request) {
  return adminRoute(request, async (admin) =>
    saveTier(
      await parseJsonBody(request, quotaTierInputSchema),
      undefined,
      admin.id,
    ),
  );
}
