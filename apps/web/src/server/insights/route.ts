import type { ProfileUser } from "@tikhub/shared";
import type { z } from "zod";
import { adminRoute } from "../admin/route";
import { queryInput, userRoute } from "../user-route";

export function insightRoute<Query extends z.ZodType>(
  request: Request,
  schema: Query,
  read: (user: ProfileUser, query: z.output<Query>) => Promise<unknown>,
  admin = false,
) {
  admin ||= new URL(request.url).searchParams.getAll("scope").includes("all");
  return (admin ? adminRoute : userRoute)(request, (user) =>
    read(user, queryInput(request, schema)),
  );
}
