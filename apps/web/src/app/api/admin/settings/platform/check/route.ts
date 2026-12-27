import { platformCheckSchema } from "@tikhub/shared";
import { adminRoute } from "@/server/admin/route";
import { parseJsonBody } from "@/server/http";
import { checkSavedPlatform } from "@/server/platform-oauth";

export async function POST(request: Request) {
  return adminRoute(request, async () =>
    checkSavedPlatform(
      (await parseJsonBody(request, platformCheckSchema)).platform,
    ),
  );
}
