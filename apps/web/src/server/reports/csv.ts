import { ERROR_CODES } from "@tikhub/shared";
import { ApiFailure } from "../http";

export const exportMaxRows = 10_000;
type Cell = string | number | null;
type Csv = { name: string; headers: string[]; rows: Cell[][] };

export function assertExportSize(size: number) {
  if (size > exportMaxRows)
    throw new ApiFailure(
      ERROR_CODES.EXPORT_ROW_LIMIT_EXCEEDED,
      "Narrow the filters to export at most 10000 rows",
      { maxRows: exportMaxRows },
    );
}

function escapeCell(cell: Cell) {
  let text = cell === null ? "" : String(cell);
  if (/^[\t\r\n]/.test(text) || /^[\s\p{Cc}\p{Cf}]*[=+@-]/u.test(text))
    text = `'${text}`;
  return /[,"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function csvResponse({ name, headers, rows }: Csv) {
  assertExportSize(rows.length);
  const csv = [headers, ...rows]
    .map((row) => row.map(escapeCell).join(","))
    .join("\r\n");
  return new Response(`\uFEFF${csv}\r\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
