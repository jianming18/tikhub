import { multipartRequestSchema } from "@tikhub/shared";
import { parseJsonBody } from "@/server/http";
import { multipartStep } from "@/server/multipart";
import { userRoute } from "@/server/user-route";

export function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return userRoute(request, async (user) => {
    const { part } = await parseJsonBody(request, multipartRequestSchema);
    return multipartStep(user.id, (await params).id, part);
  });
}
