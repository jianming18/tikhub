import {
  type Publication,
  type PublishTarget,
  publishCalendarRescheduleSchema,
  publishEditSchema,
} from "@tikhub/shared";
import { z } from "zod";
import { mockEnabled } from "@/lib/config";
import { getPublication } from "@/mocks/client";
import { editPublication } from "@/mocks/publish-actions";
import { mockReschedulePublication } from "@/mocks/publish-targets";
import { mockMutation, withMockSession } from "@/mocks/route";
import { parseJsonBody } from "@/server/http";
import { reschedulePublication } from "@/server/publish-calendar";
import {
  changePublication,
  getPublication as realGET,
} from "@/server/publishing";
import { userRoute } from "@/server/user-route";

type Context = { params: Promise<{ id: string }> };
const patchSchema = z.union([
  publishCalendarRescheduleSchema,
  publishEditSchema,
]);

export function GET(request: Request, { params }: Context) {
  if (mockEnabled)
    return withMockSession(async (actor) =>
      getPublication(actor, (await params).id),
    );
  return userRoute(request, async (user) =>
    realGET(user.id, (await params).id),
  );
}

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  if (mockEnabled) {
    return mockMutation<
      z.infer<typeof patchSchema>,
      Publication | { target: PublishTarget }
    >(patchSchema, (actor, input) =>
      "expectedVersion" in input
        ? mockReschedulePublication(actor.userId, id, input)
        : editPublication(actor, id, input),
    )(request);
  }
  return userRoute(request, async (user) => {
    const input = await parseJsonBody(request, patchSchema);
    return "expectedVersion" in input
      ? reschedulePublication(user.id, id, input)
      : changePublication(user.id, id, input);
  });
}
