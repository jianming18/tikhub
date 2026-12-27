import {
  ERROR_CODES,
  publishStatusSchema,
  userRoleSchema,
} from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import { GET } from "@/app/api/publish/export/route";
import { getPublications } from "./client";
import { publishRecords } from "./data";

vi.mock("@/lib/config", () => ({ mockEnabled: true }));
vi.mock("@/lib/dev-session-server", () => ({
  getDevSession: async () => actor,
}));
const actor = { userId: "user-alex", role: userRoleSchema.enum.admin };
const download = (filter = "") =>
  GET(new Request(`http://localhost/api/publish/export?${filter}`));

it("exports only history targets from mixed mock batches and preserves ungrouped drafts", async () => {
  const seed = publishRecords.find((row) => row.id === "publish-studio");
  if (!seed) throw new Error("Missing publication fixture");
  const state = publishStatusSchema.enum;
  const start = publishRecords.length;
  publishRecords.push(
    ...[state.queued, state.cancelled, state.draft].map((status, i) => ({
      ...seed,
      id: `mixed-${i}`,
      batchId: "mixed",
      status,
    })),
  );
  try {
    const history = await getPublications(actor, {
      groupBy: "batch",
      page: 1,
      pageSize: 100,
    });
    if (!history.ok) throw new Error(history.error.code);
    const csv = await download();
    const ids = (await csv.text())
      .trimEnd()
      .split("\r\n")
      .slice(1)
      .map((line) => line.split(",")[0]);
    expect(ids.sort()).toEqual(history.data.items.map((row) => row.id).sort());
    expect(ids).toEqual(expect.arrayContaining(["mixed-0", "mixed-1"]));
    expect(ids).not.toContain("mixed-2");
    expect(
      await getPublications(actor, {
        status: state.draft,
        page: 1,
        pageSize: 100,
      }),
    ).toMatchObject({
      data: {
        items: expect.arrayContaining([
          expect.objectContaining({ id: "mixed-2" }),
        ]),
      },
    });
    const invalid = await download(`status=${state.draft}`);
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error.code).toBe(
      ERROR_CODES.VALIDATION_ERROR,
    );
  } finally {
    publishRecords.splice(start);
  }
});
