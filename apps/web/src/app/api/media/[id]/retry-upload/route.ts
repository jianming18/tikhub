import { mediaPutRetrySchema } from "@tikhub/shared";
import { parseJsonBody } from "@/server/http";
import { retryMediaPut } from "@/server/media";
import { userRoute } from "@/server/user-route";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return userRoute(request, async (user) =>
    retryMediaPut(
      user.id,
      id,
      await parseJsonBody(request, mediaPutRetrySchema),
    ),
  );
}
