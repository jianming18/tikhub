import { storagePreflightSchema } from "@tikhub/shared";
import { inspectR2 } from "@/server/admin/r2-preflight";
import { adminRoute } from "@/server/admin/route";
import { parseJsonBody } from "@/server/http";

export function POST(request: Request) {
  return adminRoute(request, async () =>
    inspectR2(await parseJsonBody(request, storagePreflightSchema)),
  );
}
