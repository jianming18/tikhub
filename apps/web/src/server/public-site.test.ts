import { ApiFailure, ERROR_CODES } from "@tikhub/shared";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  readSetting: vi.fn(),
  isInitialized: vi.fn(),
  registrationEnabled: vi.fn(),
  getSessionUser: vi.fn(),
  getSessionCookie: vi.fn(),
  headers: vi.fn(async () => new Headers()),
  connection: vi.fn(async () => {}),
}));

vi.mock("@tikhub/shared/server", async (load) => ({
  ...(await load<typeof import("@tikhub/shared/server")>()),
  createLogger: () => mocks.logger,
}));
vi.mock("./database", () => ({
  readSetting: mocks.readSetting,
  isInitialized: mocks.isInitialized,
  registrationEnabled: mocks.registrationEnabled,
}));
vi.mock("./auth-guard", () => ({ getSessionUser: mocks.getSessionUser }));
vi.mock("better-auth/cookies", () => ({
  getSessionCookie: mocks.getSessionCookie,
}));
vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("next/server", () => ({ connection: mocks.connection }));

import {
  getPublicContact,
  hasPublicSession,
  publicRegistration,
} from "./public-site";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSessionCookie.mockReturnValue("session");
});

it("returns configured public contact details", async () => {
  mocks.readSetting.mockResolvedValue({
    valueJson: { supportEmail: "help@example.test", operatorName: "Ops" },
  });
  await expect(getPublicContact()).resolves.toMatchObject({
    supportEmail: "help@example.test",
    operatorName: "Ops",
  });
  expect(mocks.logger.warn).not.toHaveBeenCalled();
});

it("reports an unconfigured support email explicitly", async () => {
  mocks.readSetting.mockResolvedValue(undefined);
  await expect(getPublicContact()).resolves.toMatchObject({
    supportEmail: null,
  });
  expect(mocks.logger.warn).toHaveBeenCalledWith(
    "Public support email is unconfigured",
  );
});

it("fails explicitly when public contact settings cannot be read", async () => {
  const error = new Error("database offline");
  mocks.readSetting.mockRejectedValue(error);
  await expect(getPublicContact()).rejects.toBe(error);
  expect(mocks.logger.error).toHaveBeenCalledWith(
    { err: error },
    "Public support settings unavailable",
  );
});

it("fails explicitly when stored public contact settings are invalid", async () => {
  mocks.readSetting.mockResolvedValue({
    valueJson: { supportEmail: "not-an-email" },
  });
  await expect(getPublicContact()).rejects.toThrow();
  expect(mocks.logger.error).toHaveBeenCalledWith(
    { err: expect.any(Error) },
    "Public support settings unavailable",
  );
});

it("treats a missing session cookie as signed out without querying", async () => {
  mocks.getSessionCookie.mockReturnValue(undefined);
  await expect(hasPublicSession()).resolves.toBe(false);
  expect(mocks.getSessionUser).not.toHaveBeenCalled();
});

it("reports signed-in and disabled users without hiding database failures", async () => {
  mocks.getSessionUser.mockResolvedValueOnce({ user: { id: "user" } });
  await expect(hasPublicSession()).resolves.toBe(true);
  mocks.getSessionUser.mockResolvedValueOnce(null);
  await expect(hasPublicSession()).resolves.toBe(false);
  mocks.getSessionUser.mockRejectedValueOnce(
    new ApiFailure(ERROR_CODES.USER_DISABLED, "User account is disabled"),
  );
  await expect(hasPublicSession()).resolves.toBe(false);
  expect(mocks.logger.error).not.toHaveBeenCalled();

  const error = new Error("database offline");
  mocks.getSessionUser.mockRejectedValueOnce(error);
  await expect(hasPublicSession()).rejects.toBe(error);
  expect(mocks.logger.error).toHaveBeenCalledWith(
    { err: error },
    "Public session lookup failed",
  );
});

it("reports registration state and logs explicit failures", async () => {
  mocks.isInitialized.mockResolvedValueOnce(false);
  await expect(publicRegistration()).resolves.toBe("unavailable");
  mocks.isInitialized.mockResolvedValueOnce(true);
  mocks.registrationEnabled.mockResolvedValueOnce(true);
  await expect(publicRegistration()).resolves.toBe("open");
  mocks.isInitialized.mockResolvedValueOnce(true);
  mocks.registrationEnabled.mockResolvedValueOnce(false);
  await expect(publicRegistration()).resolves.toBe("closed");

  const error = new Error("database offline");
  mocks.isInitialized.mockRejectedValueOnce(error);
  await expect(publicRegistration()).resolves.toBe("failed");
  expect(mocks.logger.warn).toHaveBeenCalledWith(
    { err: error },
    "Public registration settings unavailable",
  );
});
