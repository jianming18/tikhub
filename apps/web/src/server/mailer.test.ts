import { ERROR_CODES } from "@tikhub/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleApiError } from "./http";
import { createMailer, requireMailer } from "./mailer";

const mocks = vi.hoisted(() => ({ readSetting: vi.fn(), send: vi.fn() }));
vi.mock("./database", () => ({
  readSetting: mocks.readSetting,
  webDb: vi.fn(),
}));

describe("SMTP adapter", () => {
  beforeEach(() => mocks.readSetting.mockReset());

  it.each([
    undefined,
    { valueJson: { enabled: false } },
    {
      valueJson: {
        enabled: true,
        host: "",
        port: 587,
        from: "mail@example.test",
        username: "",
      },
    },
    {
      valueJson: {
        enabled: true,
        host: "smtp.example.test",
        port: 587,
        from: "mail@example.test",
        username: "required",
      },
    },
  ])(
    "returns service unavailable for missing, disabled or incomplete SMTP",
    async (setting) => {
      mocks.readSetting.mockResolvedValue(setting);
      const error = await requireMailer().catch((failure) => failure);
      const response = handleApiError(error, { error: vi.fn() });
      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toMatchObject({
        ok: false,
        error: { code: ERROR_CODES.EMAIL_SERVICE_DISABLED },
      });
    },
  );
});
vi.mock("@tikhub/db", async (load) => ({
  ...(await load<typeof import("@tikhub/db")>()),
  recordMailResult: vi.fn(async () => {}),
}));
vi.mock("@tikhub/shared/server", async (load) => ({
  ...(await load<typeof import("@tikhub/shared/server")>()),
  createSmtpMailer: () => ({ send: mocks.send }),
}));
it.each([
  ["reset", "重置密码"],
  ["verification", "验证邮箱"],
] as const)("sends Chinese %s links", async (purpose, title) => {
  const mailer = createMailer({
    enabled: true,
    host: "smtp.example.test",
    port: 587,
    from: "mail@example.test",
    username: "",
  });
  const link = "https://example.test/confirm?token=test";
  await mailer?.sendLink("to@example.test", link, purpose);
  expect(mocks.send).toHaveBeenLastCalledWith("to@example.test", {
    subject: `Tikhub · ${title}`,
    text: expect.stringContaining(link),
    html: expect.stringContaining(`href="${link}"`),
  });
});
