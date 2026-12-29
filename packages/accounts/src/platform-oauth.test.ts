import type { Db } from "@tikhub/db";
import { ERROR_CODES, platformSchema } from "@tikhub/shared";
import { encryptJson, encryptSecret } from "@tikhub/shared/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkSavedPlatform, platformClientFor } from "./platform-oauth.js";

const logger = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@tikhub/shared/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tikhub/shared/server")>();
  return { ...actual, createLogger: () => logger };
});

const master = "5a".repeat(32);
const { youtube } = platformSchema.enum;

function fakeDb(setting: Record<string, unknown> | undefined) {
  const chain = {
    from: () => chain,
    where: () => chain,
    limit: async () => (setting ? [setting] : []),
  };
  return {
    select: () => chain,
  } as unknown as Db;
}

describe("platform OAuth client", () => {
  beforeEach(() => {
    logger.error.mockClear();
  });

  it("builds the redirect URI from the site origin and decrypts the client secret", async () => {
    const db = fakeDb({
      key: "platform_youtube",
      valueJson: { clientId: "client-id" },
      secretsEncrypted: encryptJson({ clientSecret: "client-secret" }, master),
    });
    await expect(
      platformClientFor(youtube, {
        db,
        master,
        siteOrigin: async () => "https://site.example.test",
      }),
    ).resolves.toEqual({
      clientId: "client-id",
      clientSecret: "client-secret",
      redirectUri:
        "https://site.example.test/api/accounts/oauth/youtube/callback",
    });
    await expect(
      checkSavedPlatform(youtube, {
        db,
        master,
        siteOrigin: async () => "https://site.example.test",
      }),
    ).resolves.toBeNull();
  });

  it("rejects missing or incomplete credentials as incomplete configuration", async () => {
    for (const setting of [
      undefined,
      { valueJson: { clientId: "client-id" }, secretsEncrypted: null },
      {
        valueJson: { clientId: "client-id" },
        secretsEncrypted: encryptJson({ clientSecret: "   " }, master),
      },
      {
        valueJson: {},
        secretsEncrypted: encryptJson(
          { clientSecret: "client-secret" },
          master,
        ),
      },
    ]) {
      await expect(
        platformClientFor(youtube, {
          db: fakeDb(setting),
          master,
          siteOrigin: async () => "https://site.example.test",
        }),
      ).rejects.toMatchObject({
        code: ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
        message: "Platform OAuth credentials are missing",
      });
    }
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("reports stored credentials that cannot be decrypted as decryption failures", async () => {
    for (const secretsEncrypted of [
      "not-encrypted",
      encryptJson({ clientSecret: "client-secret" }, "6b".repeat(32)),
      encryptSecret("not-json", master),
    ]) {
      const deps = {
        db: fakeDb({
          valueJson: { clientId: "client-id" },
          secretsEncrypted,
        }),
        master,
        siteOrigin: async () => "https://site.example.test",
      };
      await expect(platformClientFor(youtube, deps)).rejects.toMatchObject({
        code: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
        message: "Platform OAuth credentials could not be decrypted",
      });
      await expect(checkSavedPlatform(youtube, deps)).rejects.toMatchObject({
        code: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
      });
    }
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), platform: youtube }),
      "Platform OAuth credentials could not be decrypted",
    );
  });
});
