import { aiSettingsTestSchema } from "@tikhub/shared";
import { adminRoute } from "@/server/admin/route";
import { listAiModels } from "@/server/admin/settings";
import { parseJsonBody } from "@/server/http";

export async function POST(request: Request) {
  return adminRoute(request, async () =>
    listAiModels(await parseJsonBody(request, aiSettingsTestSchema)),
  );
}
