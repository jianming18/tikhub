import { ERROR_CODES, responseStatuses } from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import { WebErrorsService } from "../../common/web-errors.service.js";
import { AdminSettingsController } from "./admin-settings.controller.js";

const { recordWebError } = vi.hoisted(() => ({
  recordWebError: vi.fn(async () => {}),
}));
vi.mock("@tikhub/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tikhub/db")>()),
  recordWebError,
}));

it("records invalid settings warnings without configuration data", async () => {
  recordWebError.mockClear();
  const settings = vi.fn();
  const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
  const webErrors = new WebErrorsService(logger as never);
  const controller = new AdminSettingsController(
    { getSettings: settings } as never,
    webErrors,
  );
  settings.mockResolvedValueOnce({ invalidGroups: [] }).mockResolvedValue({
    invalidGroups: ["scheduler", "smtp"],
    smtp: "private",
  });
  const admin = { id: "admin" } as never;
  await controller.get(admin);
  expect(recordWebError).not.toHaveBeenCalled();
  await controller.get(admin);
  await controller.get(admin);
  expect(recordWebError).toHaveBeenCalledTimes(2);
  expect(recordWebError).toHaveBeenCalledWith({
    page: "api",
    operation: "invalid-settings",
    code: ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
    status: responseStatuses[ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE],
  });
  expect(JSON.stringify(recordWebError.mock.calls)).not.toContain("private");
});
