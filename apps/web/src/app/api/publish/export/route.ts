import { publishRecords } from "@tikhub/db";
import { publishExportQuerySchema } from "@tikhub/shared";
import { desc } from "drizzle-orm";
import { getPublications, mockPublicationScope } from "@/mocks/client";
import { webDb } from "@/server/database";
import { publicationFilters } from "@/server/publishing";
import { assertExportSize, exportMaxRows } from "@/server/reports/csv";
import { mockReportData, reportRoute } from "@/server/reports/route";
import { publishCsv } from "@/server/reports/rows";
import { serializePublication } from "@/server/serialization";

export function GET(request: Request) {
  return reportRoute(
    request,
    publishExportQuerySchema,
    async (owner, query) => {
      const filters = await publicationFilters(owner, query, "history");
      return async () => {
        const rows = await webDb()
          .select()
          .from(publishRecords)
          .where(filters)
          .orderBy(desc(publishRecords.createdAt), desc(publishRecords.id))
          .limit(exportMaxRows + 1);
        assertExportSize(rows.length);
        return publishCsv(rows.map(serializePublication));
      };
    },
    (actor, query) => {
      mockReportData(mockPublicationScope(actor, query));
      return async () => {
        const { items } = mockReportData(
          await getPublications(
            actor,
            {
              ...query,
              page: 1,
              pageSize: exportMaxRows + 1,
            },
            "history",
          ),
        );
        return publishCsv(items);
      };
    },
  );
}
