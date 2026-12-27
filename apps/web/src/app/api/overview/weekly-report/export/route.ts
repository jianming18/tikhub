import { weeklyExportQuerySchema, weeklyResultSchema } from "@tikhub/shared";
import { mockInsightAccounts, mockWeekly } from "@/mocks/overview-insights";
import { insightAccounts } from "@/server/insights/scope";
import { readWeeklyReport } from "@/server/insights/weekly";
import { assertExportSize } from "@/server/reports/csv";
import { mockReportData, reportRoute } from "@/server/reports/route";
import { weeklyCsv } from "@/server/reports/rows";

export function GET(request: Request) {
  return reportRoute(
    request,
    weeklyExportQuerySchema,
    async (owner, query) => {
      const accounts = await insightAccounts(owner, query);
      return async () => {
        assertExportSize(accounts.length);
        return weeklyCsv(
          weeklyResultSchema.parse(
            await readWeeklyReport(
              query.scope === "all" ? null : owner,
              query.weekStart,
              accounts,
            ),
          ),
        );
      };
    },
    (actor, query) => {
      mockReportData(mockInsightAccounts(actor, query));
      return () =>
        weeklyCsv(
          weeklyResultSchema.parse(mockReportData(mockWeekly(actor, query))),
        );
    },
  );
}
