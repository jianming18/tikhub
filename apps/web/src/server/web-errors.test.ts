import { ERROR_CODES } from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import { GET } from "@/app/api/admin/settings/route";

const { values, settings } = vi.hoisted(() => ({
  values: vi.fn(() => ({ onConflictDoNothing: async () => {} })),
  settings: vi.fn(),
}));
vi.mock("./database", () => ({
  webDb: () => ({ insert: () => ({ values }) }),
}));
vi.mock("./auth-guard", () => ({
  requireAdmin: async () => ({ id: "admin" }),
  requireUser: async () => ({ id: "user" }),
}));
vi.mock("./admin/settings", () => ({ getSettings: settings }));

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
