import type { Db } from "@tikhub/db";
import { ERROR_CODES, platformSchema } from "@tikhub/shared";
import { encryptJson } from "@tikhub/shared/server";
import { describe, expect, it } from "vitest";
import { checkSavedPlatform, platformClientFor } from "./platform-oauth.js";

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

  it("rejects missing or invalid credentials as incomplete configuration", async () => {
    for (const setting of [
      undefined,
      { valueJson: { clientId: "client-id" }, secretsEncrypted: null },
      {
        valueJson: { clientId: "client-id" },
        secretsEncrypted: "not-encrypted",
      },
      {
        valueJson: { clientId: "client-id" },
        secretsEncrypted: encryptJson({ clientSecret: "   " }, master),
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
  });
});
