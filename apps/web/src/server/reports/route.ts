import { ERROR_CODES } from "@tikhub/shared";
import { csvResponse } from "@tikhub/shared/server";
import type { z } from "zod";
import { adminRoute } from "../admin/route";
import { errorJson } from "../http";
import { consumeExportBudget } from "../rate-limit";
import { queryInput, userRoute } from "../user-route";

type Report = Parameters<typeof csvResponse>[0];
type LoadReport = () => Report | Promise<Report>;

function exportRateLimited(retryAfter: number) {
  const response = errorJson(
    ERROR_CODES.RATE_LIMITED,
    "Too many report exports",
  );
  response.headers.set("Retry-After", String(retryAfter));
  return response;
}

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
