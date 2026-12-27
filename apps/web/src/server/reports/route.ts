import { type ApiResponse, ERROR_CODES, userRoleSchema } from "@tikhub/shared";
import type { z } from "zod";
import { mockEnabled } from "@/lib/config";
import { getDevSession } from "@/lib/dev-session-server";
import type { MockActor } from "@/mocks/auth";
import { consumeMockExportBudget } from "@/mocks/report-exports";
import { adminRoute } from "../admin/route";
import { ApiFailure, errorJson, handleApiError } from "../http";
import { webLogger } from "../log";
import { queryInput, userRoute } from "../user-route";
import { csvResponse } from "./csv";
import { consumeExportBudget, exportRateLimited } from "./limit";

type Report = Parameters<typeof csvResponse>[0];
type LoadReport = () => Report | Promise<Report>;

export function mockReportData<T>(result: ApiResponse<T>) {
  if (!result.ok)
    throw new ApiFailure(
      result.error.code,
      result.error.message,
      result.error.details,
    );
  return result.data;
}

export async function reportRoute<Query extends z.ZodType>(
  request: Request,
  schema: Query,
  prepare: (owner: string, query: z.output<Query>) => Promise<LoadReport>,
  mock: (actor: MockActor, query: z.output<Query>) => LoadReport,
  admin = false,
) {
  admin ||= new URL(request.url).searchParams.getAll("scope").includes("all");
  if (mockEnabled) {
    try {
      const session = await getDevSession();
      if (!session)
        return errorJson(ERROR_CODES.UNAUTHORIZED, "A session is required");
      if (admin && session.role !== userRoleSchema.enum.admin)
        return errorJson(
          ERROR_CODES.FORBIDDEN,
          "Administrator access required",
        );
      const query = queryInput(request, schema);
      const load = mock(session, query);
      const retryAfter = consumeMockExportBudget(session.userId);
      return retryAfter
        ? exportRateLimited(retryAfter)
        : csvResponse(await load());
    } catch (error) {
      return handleApiError(error, webLogger);
    }
  }
  return (admin ? adminRoute : userRoute)(request, async ({ id }) => {
    const load = await prepare(id, queryInput(request, schema));
    const retryAfter = await consumeExportBudget(id);
    return retryAfter
      ? exportRateLimited(retryAfter)
      : csvResponse(await load());
  });
}
