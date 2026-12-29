import { beforeEach, describe, expect, it, vi } from "vitest";
import { ERROR_CODES } from "../errors.js";
import { encryptJson, encryptSecret } from "./crypto.js";
import { mailerFromSettings } from "./smtp.js";

const logger = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("./logger.js", () => ({ createLogger: () => logger }));

const master = "5a".repeat(32);
const settings = {
  enabled: true,
  host: "mail.example.test",
  port: 587,
  from: "sender@example.test",
  username: "sender",
};

describe("mailerFromSettings", () => {
  beforeEach(() => {
    logger.error.mockClear();
  });

  it("builds a mailer from saved credentials and leaves disabled or incomplete settings unconfigured", () => {
    expect(
      mailerFromSettings(
        {
          valueJson: settings,
          secretsEncrypted: encryptJson({ password: "secret" }, master),
        },
        master,
      ),
    ).not.toBeNull();
    for (const setting of [
      undefined,
      {
        valueJson: { ...settings, enabled: false },
        secretsEncrypted: "not-encrypted",
      },
      { valueJson: { ...settings, host: "" }, secretsEncrypted: null },
      { valueJson: settings, secretsEncrypted: null },
    ]) {
      expect(mailerFromSettings(setting, master)).toBeNull();
    }
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("throws an explicit decryption error instead of reporting SMTP as disabled", () => {
    for (const secretsEncrypted of [
      "not-encrypted",
      encryptJson({ password: "secret" }, "6b".repeat(32)),
      encryptSecret("not-json", master),
    ]) {
      expect(() =>
        mailerFromSettings({ valueJson: settings, secretsEncrypted }, master),
      ).toThrow(
        expect.objectContaining({
          code: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
          message: "SMTP credentials could not be decrypted",
        }),
      );
    }
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error) }),
      "Stored SMTP credentials could not be decrypted",
    );
  });
});
