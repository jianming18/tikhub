import { ERROR_CODES } from "@tikhub/shared";
import { encryptJson } from "@tikhub/shared/server";
import { expect, it, vi } from "vitest";
import { SettingsCredentialsService } from "./settings-credentials.service.js";

const { send, mailer, connect, readSetting } = vi.hoisted(() => {
  const send = vi.fn();
  return {
    send,
    mailer: vi.fn(() => ({ send })),
    connect: vi.fn(),
    readSetting: vi.fn(),
  };
});
vi.mock("@tikhub/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tikhub/db")>()),
  readSetting,
}));
vi.mock("../../config/env.js", () => ({
  getApiEnv: () => ({ ENCRYPTION_MASTER_KEY: "ab".repeat(32) }),
}));

function service() {
  return new SettingsCredentialsService(
    { getDb: () => ({}) } as never,
    { testAiConnection: connect } as never,
    { createMailer: mailer } as never,
    { siteOrigin: vi.fn() } as never,
  );
}

it("requires a fresh key for a different AI path before calling the provider", async () => {
  readSetting.mockResolvedValue({
    valueJson: { baseUrl: "https://ai.example.test/v1", model: "model" },
    secretsEncrypted: encryptJson({ apiKey: "saved" }, "ab".repeat(32)),
  });
  await expect(
    service().testAi({ baseUrl: "https://ai.example.test/v2" }),
  ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_ERROR });
  expect(connect).not.toHaveBeenCalled();
  await service().testAi({ baseUrl: "https://ai.example.test/v1" });
  expect(connect).toHaveBeenCalledWith(
    expect.objectContaining({ apiKey: "saved" }),
  );
});
it("binds saved SMTP credentials to host and port and allows explicit replacement", async () => {
  const to = "me@example.test";
  const host = "mail.example.test";
  readSetting.mockResolvedValue({
    valueJson: { host, port: 587, from: to, username: "sender" },
    secretsEncrypted: encryptJson({ password: "saved" }, "ab".repeat(32)),
  });
  for (const change of [{ host: "other.example.test" }, { port: 465 }]) {
    await expect(service().testSmtp({ to, ...change })).rejects.toMatchObject({
      code: ERROR_CODES.VALIDATION_ERROR,
    });
  }
  expect(mailer).not.toHaveBeenCalled();
  await service().testSmtp({ to, host });
  expect(mailer).toHaveBeenCalledWith(
    expect.objectContaining({ password: "saved" }),
  );
  await service().testSmtp({ to, host: "other.example.test", password: "new" });
  expect(mailer).toHaveBeenLastCalledWith(
    expect.objectContaining({ password: "new" }),
  );
  expect(send).toHaveBeenCalledTimes(2);
});
it("reports corrupted stored credentials as decryption failures", async () => {
  mailer.mockClear();
  connect.mockClear();
  readSetting.mockResolvedValue({
    valueJson: {
      enabled: true,
      host: "mail.example.test",
      port: 587,
      from: "me@example.test",
      username: "sender",
    },
    secretsEncrypted: "not-encrypted",
  });
  await expect(
    service().testSmtp({ to: "me@example.test" }),
  ).rejects.toMatchObject({
    code: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
    message: "SMTP credentials could not be decrypted",
  });
  expect(mailer).not.toHaveBeenCalled();
  readSetting.mockResolvedValue({
    valueJson: {
      enabled: true,
      baseUrl: "https://ai.example.test/v1",
      model: "model",
    },
    secretsEncrypted: "not-encrypted",
  });
  await expect(service().testAi({})).rejects.toMatchObject({
    code: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
    message: "AI credentials could not be decrypted",
  });
  expect(connect).not.toHaveBeenCalled();
});
