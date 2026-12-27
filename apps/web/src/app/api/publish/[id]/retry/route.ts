import { publishRetrySchema } from "@tikhub/shared";
import { mockRetryTarget } from "@/mocks/publish-targets";
import { retryTarget } from "@/server/publish-batches";
import { publishTargetMutation } from "@/server/publish-target-route";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return publishTargetMutation(
    publishRetrySchema,
    (owner, input) => retryTarget(owner, id, input),
    (owner, input) => mockRetryTarget(owner, id, input),
  )(request);
}
