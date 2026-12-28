import { adminLogsExportQuerySchema, ERROR_CODES } from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import { GET } from "@/app/api/admin/ops/logs/export/route";
import { ApiFailure } from "../http";

const { requireAdmin, listAdminLogs } = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  listAdminLogs: vi.fn(),
}));
vi.mock("../auth-guard", () => ({ requireAdmin }));
vi.mock("../admin/logs", () => ({ listAdminLogs }));
vi.mock("../rate-limit", () => ({ consumeExportBudget: async () => 0 }));

const row = {
  id: "log-1",
  timestamp: "2026-03-01T00:00:00.000Z",
  level: "warn",
  kind: "platform",
  label: "rate_limited",
  target: "tiktok",
  summary: "平台接口触发限流",
};
const download = (query: string) =>
  GET(new Request(`http://localhost/api/admin/ops/logs/export?${query}`));

it("requires admin access and exports only matching rows", async () => {
  requireAdmin.mockRejectedValueOnce(
    new ApiFailure(ERROR_CODES.UNAUTHORIZED, "A session is required"),
  );
  expect((await download("")).status).toBe(401);
  requireAdmin.mockRejectedValueOnce(
    new ApiFailure(ERROR_CODES.FORBIDDEN, "Administrator access required"),
  );
  expect((await download("")).status).toBe(403);
  requireAdmin.mockResolvedValue({ id: "admin" });
  expect((await download("page=2")).status).toBe(400);
  listAdminLogs.mockImplementation(
    async (
      _adminId: string,
      query: { kind: string; level: string; q?: string },
    ) => {
      const matched =
        query.kind === "platform" &&
        query.level === "warn" &&
        query.q === "VIDEO_LIST";
      return {
        counts: {
          all: matched ? 1 : 0,
          info: 0,
          warn: matched ? 1 : 0,
          error: 0,
        },
        items: matched ? [row] : [],
        pagination: {
          page: 1,
          pageSize: 10001,
          total: matched ? 1 : 0,
          totalPages: 1,
        },
      };
    },
  );
  const response = await download("kind=platform&level=warn&q=VIDEO_LIST");
  expect(response.headers.get("Content-Disposition")).toBe(
    'attachment; filename="admin-logs.csv"',
  );
  const lines = (await response.text()).trimEnd().split("\r\n");
  expect(lines).toHaveLength(2);
  const excluded = await download("kind=job&level=warn&q=VIDEO_LIST");
  expect((await excluded.text()).trimEnd()).toBe(lines[0]);
  expect(lines[0]).toBe("id,timestamp_utc,level,kind,label,target,summary");
  expect(lines[1]).toContain(
    ",warn,platform,rate_limited,tiktok,平台接口触发限流",
  );
});
it("shares the date and keyword limits without accepting list pagination", () => {
  expect(adminLogsExportQuerySchema.parse({ q: " hi " })).toEqual({
    level: "all",
    kind: "all",
    q: "hi",
  });
  for (const input of [
    { from: "2026-01-01" },
    { from: "2026-01-01", to: "2026-04-02" },
    { q: "x".repeat(121) },
    { pageSize: 100 },
    { kind: "invalid" },
  ])
    expect(adminLogsExportQuerySchema.safeParse(input).success).toBe(false);
});
