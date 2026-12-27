import {
  publishCalendarRescheduleSchema,
  publishEditSchema,
} from "@tikhub/shared";
import { z } from "zod";
import { parseJsonBody } from "@/server/http";
import { reschedulePublication } from "@/server/publish-calendar";
import { changePublication, getPublication } from "@/server/publishing";
import { userRoute } from "@/server/user-route";

type Context = { params: Promise<{ id: string }> };
const patchSchema = z.union([
  publishCalendarRescheduleSchema,
  publishEditSchema,
]);

export function GET(request: Request, { params }: Context) {
  return userRoute(request, async (user) =>
    getPublication(user.id, (await params).id),
  );
}

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  return userRoute(request, async (user) => {
    const input = await parseJsonBody(request, patchSchema);
    return "expectedVersion" in input
      ? reschedulePublication(user.id, id, input)
      : changePublication(user.id, id, input);
  });
}
