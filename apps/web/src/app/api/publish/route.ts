import { publishQuerySchema, publishSubmitSchema } from "@tikhub/shared";
import type { NextRequest } from "next/server";
import { publish } from "@/server/publish-submit";
import { publishTargetMutation } from "@/server/publish-target-route";
import { listPublications } from "@/server/publishing";
import { queryInput, userRoute } from "@/server/user-route";

export function GET(request: NextRequest) {
  return userRoute(request, (user) =>
    listPublications(user.id, queryInput(request, publishQuerySchema)),
  );
}

export const POST = publishTargetMutation(publishSubmitSchema, publish);
