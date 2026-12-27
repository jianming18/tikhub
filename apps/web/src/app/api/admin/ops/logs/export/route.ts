import {
  type AdminLogsResult,
  adminLogsExportQuerySchema,
} from "@tikhub/shared";
import { mockAdminLogs } from "@/mocks/admin-insights";
import { listAdminLogs } from "@/server/admin/logs";
import { assertExportSize, exportMaxRows } from "@/server/reports/csv";
import { mockReportData, reportRoute } from "@/server/reports/route";

function logsCsv({ items, pagination }: AdminLogsResult) {
  assertExportSize(pagination.total);
  return {
    name: "admin-logs.csv",
    headers: [
      "id",
      "timestamp_utc",
      "level",
      "kind",
      "label",
      "target",
      "summary",
    ],
    rows: items.map((r) => [
      r.id,
      r.timestamp,
      r.level,
      r.kind,
      r.label,
      r.target,
      typeof r.summary === "string" ? r.summary : JSON.stringify(r.summary),
    ]),
  };
}
// Read one bounded snapshot. Pagination is never accepted from the export URL.
const page = { page: 1, pageSize: exportMaxRows + 1 };
export function GET(request: Request) {
  return reportRoute(
    request,
    adminLogsExportQuerySchema,
    async (adminId, query) => async () =>
      logsCsv(await listAdminLogs(adminId, { ...query, ...page })),
    (actor, query) => () =>
      logsCsv(
        mockReportData(mockAdminLogs(actor.userId, { ...query, ...page })),
      ),
    true,
  );
}
