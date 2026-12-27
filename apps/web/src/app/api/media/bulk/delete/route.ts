import { bulkDeleteSchema, type ErrorCode } from "@tikhub/shared";
import { mockDeleteMediaBatch } from "@/mocks/media-governance";
import { governanceMutation } from "@/server/governance-route";
import { responseStatuses } from "@/server/http";
import { deleteMediaBatch } from "@/server/media-organization";
import { recordWebError } from "@/server/web-errors";

async function logFailures(
  results: { id: string; error?: { code: ErrorCode } }[],
) {
  const codes = new Set(
    results.flatMap((row) => (row.error ? [row.error.code] : [])),
  );
  await Promise.all(
    [...codes].map((code) =>
      recordWebError({
        page: "api",
        operation: "bulk-delete",
        code,
        status: responseStatuses[code],
      }).catch(() => console.error("Web log unavailable", code)),
    ),
  );
}

export const POST = governanceMutation(
  bulkDeleteSchema,
  async (owner, input) => {
    const data = await deleteMediaBatch(owner, input);
    await logFailures(data.results);
    return data;
  },
  async (owner, input) => {
    const result = mockDeleteMediaBatch(owner, input);
    if (result.ok) await logFailures(result.data.results);
    return result;
  },
);
