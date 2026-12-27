import type { z } from "zod";
import { parseJsonBody } from "./http";
import { userRoute } from "./user-route";

export function publishTargetMutation<Input, Output>(
  schema: z.ZodType<Input>,
  run: (owner: string, input: Input) => Output | Promise<Output>,
) {
  return (request: Request) =>
    userRoute(request, async ({ id }) =>
      run(id, await parseJsonBody(request, schema)),
    );
}
