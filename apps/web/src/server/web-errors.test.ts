import { ERROR_CODES } from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import { GET } from "@/app/api/admin/settings/route";
import { POST } from "@/app/api/media/bulk/delete/route";
import { webErrorView } from "./web-errors";

const { values, settings, batch } = vi.hoisted(() => ({
  values: vi.fn(() => ({ onConflictDoNothing: async () => {} })),
  settings: vi.fn(),
  batch: vi.fn(),
}));
vi.mock("./database", () => ({
  webDb: () => ({ insert: () => ({ values }) }),
}));
vi.mock("./auth-guard", () => ({
  requireAdmin: async () => ({ id: "admin" }),
  requireUser: async () => ({ id: "user" }),
}));
vi.mock("./admin/settings", () => ({ getSettings: settings }));
vi.mock("./media-organization", () => ({ deleteMediaBatch: batch }));

it("logs distinct failure codes on HTTP 200 without file details", async () => {
  const results = [
    { id: "a", cleanupStatus: "deleted" },
    ...[
      ERROR_CODES.NOT_FOUND,
      ERROR_CODES.NOT_FOUND,
      ERROR_CODES.INTERNAL_ERROR,
    ].map((code, i) => ({
      id: `private${i}`,
      error: { code, message: "private.mp4" },
    })),
  ];
  batch.mockResolvedValue({ results });
  const response = await POST(
    new Request("http://localhost/api/media/bulk/delete", {
      method: "POST",
      body: JSON.stringify({
        mediaFileIds: results.map((r) => r.id),
        confirmed: true,
      }),
    }),
  );
  expect(response.status).toBe(200);
  expect((await response.json()).data.results).toEqual(results);
  const rows = values.mock.calls.flat().map(webErrorView);
  expect(rows.map((r) => [r.label, r.level])).toEqual([
    [ERROR_CODES.NOT_FOUND, "warn"],
    [ERROR_CODES.INTERNAL_ERROR, "error"],
  ]);
  expect(JSON.stringify(rows)).not.toContain("private");
});
it("warns once for repeated reads of invalid settings without configuration data", async () => {
  values.mockClear();
  const request = new Request("http://localhost/api/admin/settings");
  settings.mockResolvedValueOnce({ invalidGroups: [] }).mockResolvedValue({
    invalidGroups: ["scheduler", "smtp"],
    smtp: "private",
  });
  await GET(request);
  expect(values).not.toHaveBeenCalled();
  expect((await GET(request)).status).toBe(200);
  await GET(request);
  expect(values).toHaveBeenCalledTimes(1);
  expect(values).toHaveBeenCalledWith(
    expect.objectContaining({
      level: "warn",
      label: ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
    }),
  );
  expect(JSON.stringify(values.mock.calls)).not.toContain("private");
});
