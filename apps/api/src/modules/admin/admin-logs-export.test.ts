import {
  ApiFailure,
  adminLogsExportQuerySchema,
  ERROR_CODES,
} from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import { AdminLogsService } from "./admin-logs.service.js";

const row = {
  id: "log-1",
  timestamp: "2026-03-01T00:00:00.000Z",
  level: "warn",
  kind: "platform",
  platform: "tiktok",
  endpoint: "video_list",
  label: "rate_limited",
  target: "tiktok",
  summary: "平台接口触发限流",
} as const;

function service(assertExportBudget: () => Promise<void>) {
  return new AdminLogsService(
    { getDb: () => ({}) } as never,
    { assertExportBudget } as never,
    { summary: vi.fn() } as never,
  );
}

it("exports only matching rows with CSV headers and enforces the export budget", async () => {
  const logs = service(async () => {});
  const list = vi
    .spyOn(logs, "listAdminLogs")
    .mockImplementation(async (_adminId, query) => {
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
    });
  const query = adminLogsExportQuerySchema.parse({
    kind: "platform",
    level: "warn",
    q: "VIDEO_LIST",
  });
  const response = await logs.exportLogs("admin", query);
  expect(list).toHaveBeenCalledWith("admin", {
    ...query,
    page: 1,
    pageSize: 10001,
  });
  expect(response.headers.get("Content-Disposition")).toBe(
    'attachment; filename="admin-logs.csv"',
  );
  const lines = (await response.text()).trimEnd().split("\r\n");
  expect(lines).toHaveLength(2);
  expect(lines[0]).toBe("id,timestamp_utc,level,kind,label,target,summary");
  expect(lines[1]).toContain(
    ",warn,platform,rate_limited,tiktok,平台接口触发限流",
  );
  const excluded = await logs.exportLogs(
    "admin",
    adminLogsExportQuerySchema.parse({
      kind: "job",
      level: "warn",
      q: "VIDEO_LIST",
    }),
  );
  expect((await excluded.text()).trimEnd()).toBe(lines[0]);
});

it("rejects exports above the row limit and rate-limited requests", async () => {
  const logs = service(async () => {});
  vi.spyOn(logs, "listAdminLogs").mockResolvedValue({
    counts: { all: 10001, info: 0, warn: 0, error: 10001 },
    items: [],
    pagination: { page: 1, pageSize: 10001, total: 10001, totalPages: 1 },
  });
  await expect(
    logs.exportLogs("admin", adminLogsExportQuerySchema.parse({})),
  ).rejects.toMatchObject({
    code: ERROR_CODES.EXPORT_ROW_LIMIT_EXCEEDED,
    details: { maxRows: 10000 },
  });
  const limited = service(async () => {
    throw new ApiFailure(
      ERROR_CODES.RATE_LIMITED,
      "Too many report exports",
      undefined,
      { "Retry-After": "7" },
    );
  });
  await expect(
    limited.exportLogs("admin", adminLogsExportQuerySchema.parse({})),
  ).rejects.toMatchObject({
    code: ERROR_CODES.RATE_LIMITED,
    message: "Too many report exports",
    headers: { "Retry-After": "7" },
  });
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
