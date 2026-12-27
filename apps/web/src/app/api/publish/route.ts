import { publishQuerySchema, publishSubmitSchema } from "@tikhub/shared";
import type { NextRequest } from "next/server";
import { mockEnabled } from "@/lib/config";
import { getPublications } from "@/mocks/client";
import { mockPublish } from "@/mocks/publish-targets";
import { mockList } from "@/mocks/route";
import { publish } from "@/server/publish-submit";
import { publishTargetMutation } from "@/server/publish-target-route";
import { listPublications } from "@/server/publishing";
import { queryInput, userRoute } from "@/server/user-route";

const mockGET = mockList(publishQuerySchema, getPublications);

export function GET(request: NextRequest) {
  if (mockEnabled) return mockGET(request);
  return userRoute(request, (user) =>
    listPublications(user.id, queryInput(request, publishQuerySchema)),
  );
}

export const POST = publishTargetMutation(
  publishSubmitSchema,
  publish,
  mockPublish,
);
