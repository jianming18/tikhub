import type { ApiResponse } from "@tikhub/shared";
import type { z } from "zod";
import { mockEnabled } from "@/lib/config";
import { mockMutation } from "@/mocks/route";
import { parseJsonBody } from "./http";
import { userRoute } from "./user-route";

export function publishTargetMutation<Input, Output>(
  schema: z.ZodType<Input>,
  run: (owner: string, input: Input) => Output | Promise<Output>,
  mock: (
    owner: string,
    input: Input,
  ) => ApiResponse<Output> | Promise<ApiResponse<Output>>,
) {
  return (request: Request) =>
    mockEnabled
      ? mockMutation(schema, ({ userId }, input) => mock(userId, input))(
          request,
        )
      : userRoute(request, async ({ id }) =>
          run(id, await parseJsonBody(request, schema)),
        );
}
