import { publishCalendarQuerySchema } from "@tikhub/shared";
import type { NextRequest } from "next/server";
import { listPublishCalendar } from "@/server/publish-calendar";
import { queryInput, userRoute } from "@/server/user-route";

export function GET(request: NextRequest) {
  return userRoute(request, ({ id }) =>
    listPublishCalendar(id, queryInput(request, publishCalendarQuerySchema)),
  );
}
