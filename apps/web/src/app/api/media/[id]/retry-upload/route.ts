import { mediaPutRetrySchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { retryMockPut } from "@/mocks/media-actions";
import { mockMutation } from "@/mocks/route";
import { parseJsonBody } from "@/server/http";
import { retryMediaPut } from "@/server/media";
import { userRoute } from "@/server/user-route";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (mockEnabled)
    return mockMutation(mediaPutRetrySchema, (actor, input) =>
      retryMockPut(actor, id, input, new URL(request.url).origin),
    )(request);
  return userRoute(request, async (user) =>
    retryMediaPut(
      user.id,
      id,
      await parseJsonBody(request, mediaPutRetrySchema),
    ),
  );
}
