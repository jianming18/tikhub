import { adminLogsExportQuerySchema } from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import { GET } from "@/app/api/admin/ops/logs/export/route";

const session = vi.hoisted(() => vi.fn());
vi.mock("@/lib/config", () => ({ mockEnabled: true }));
vi.mock("@/lib/dev-session-server", () => ({ getDevSession: session }));
vi.mock("@/mocks/report-exports", () => ({ consumeMockExportBudget: () => 0 }));
const download = (query: string) =>
  GET(new Request(`http://localhost/api/admin/ops/logs/export?${query}`));
it("requires admin access and exports only matching preview rows", async () => {
  session.mockResolvedValue(null);
  expect((await download("")).status).toBe(401);
  session.mockResolvedValue({ role: "user", userId: "user" });
  expect((await download("")).status).toBe(403);
  session.mockResolvedValue({ role: "admin", userId: "admin" });
  expect((await download("page=2")).status).toBe(400);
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
    ",warn,platform,rate_limited,mock-tiktok,平台接口触发限流",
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
