import type { z } from "zod";
import { adminRoute } from "../admin/route";
import { queryInput, userRoute } from "../user-route";
import { csvResponse } from "./csv";
import { consumeExportBudget, exportRateLimited } from "./limit";

type Report = Parameters<typeof csvResponse>[0];
type LoadReport = () => Report | Promise<Report>;

export async function reportRoute<Query extends z.ZodType>(
  request: Request,
  schema: Query,
  prepare: (owner: string, query: z.output<Query>) => Promise<LoadReport>,
  admin = false,
) {
  admin ||= new URL(request.url).searchParams.getAll("scope").includes("all");
  return (admin ? adminRoute : userRoute)(request, async ({ id }) => {
    const load = await prepare(id, queryInput(request, schema));
    const retryAfter = await consumeExportBudget(id);
    return retryAfter
      ? exportRateLimited(retryAfter)
      : csvResponse(await load());
  });
}
