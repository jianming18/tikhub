import { publishCalendarQuerySchema } from "@tikhub/shared";
import type { NextRequest } from "next/server";
import { mockEnabled } from "@/lib/config";
import { mockPublishCalendar } from "@/mocks/publish-calendar";
import { mockList } from "@/mocks/route";
import { listPublishCalendar } from "@/server/publish-calendar";
import { queryInput, userRoute } from "@/server/user-route";

const mockGET = mockList(publishCalendarQuerySchema, ({ userId }, query) =>
  mockPublishCalendar(userId, query),
);

export function GET(request: NextRequest) {
  if (mockEnabled) return mockGET(request);
  return userRoute(request, ({ id }) =>
    listPublishCalendar(id, queryInput(request, publishCalendarQuerySchema)),
  );
}
