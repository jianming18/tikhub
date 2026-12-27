import { videoExportQuerySchema } from "@tikhub/shared";
import { insightAccounts } from "@/server/insights/scope";
import { listVideoSummaries } from "@/server/insights/videos";
import { assertExportSize, exportMaxRows } from "@/server/reports/csv";
import { reportRoute } from "@/server/reports/route";
import { videosCsv } from "@/server/reports/rows";

export function GET(request: Request) {
  return reportRoute(request, videoExportQuerySchema, async (owner, query) => {
    const accounts = await insightAccounts(owner, query);
    return async () =>
      videosCsv(
        await listVideoSummaries(
          owner,
          accounts,
          query,
          assertExportSize,
          exportMaxRows,
        ),
      );
  });
}
