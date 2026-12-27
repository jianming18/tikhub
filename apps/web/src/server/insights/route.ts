import type { ApiResponse, ProfileUser } from "@tikhub/shared";
import type { z } from "zod";
import { mockEnabled } from "@/lib/config";
import type { MockActor } from "@/mocks/auth";
import { mockAdminRole, withMockSession } from "@/mocks/route";
import { adminRoute } from "../admin/route";
import { handleApiError } from "../http";
import { webLogger } from "../log";
import { queryInput, userRoute } from "../user-route";

export function insightRoute<Query extends z.ZodType>(
  request: Request,
  schema: Query,
  read: (user: ProfileUser, query: z.output<Query>) => Promise<unknown>,
  mock: (
    actor: MockActor,
    query: z.output<Query>,
  ) => ApiResponse<unknown> | Promise<ApiResponse<unknown>>,
  admin = false,
) {
  admin ||= new URL(request.url).searchParams.getAll("scope").includes("all");
  if (mockEnabled)
    return withMockSession(
      (actor) => mock(actor, queryInput(request, schema)),
      admin ? mockAdminRole : undefined,
    ).catch((error) => handleApiError(error, webLogger));
  return (admin ? adminRoute : userRoute)(request, (user) =>
    read(user, queryInput(request, schema)),
  );
}
