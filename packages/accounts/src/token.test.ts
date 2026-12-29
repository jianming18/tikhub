import { ERROR_CODES, platformSchema } from "@tikhub/shared";
import { expect, it } from "vitest";
import { rotateAccountToken } from "./token.js";

it("reports undecryptable refresh tokens as credential decryption failures", async () => {
  await expect(
    rotateAccountToken(
      {} as never,
      {
        id: "account-1",
        platform: platformSchema.enum.youtube,
        refreshTokenEncrypted: "not-encrypted",
        accessTokenEncrypted: "fixture",
        grantedScopes: null,
        videoCursor: null,
        tokenExpiresAt: new Date(Date.now() + 3_600_000),
        updatedAt: new Date(),
      } as never,
      {
        master: "5a".repeat(32),
        client: { clientId: "client-id", clientSecret: "client-secret" },
      },
    ),
  ).rejects.toMatchObject({
    code: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
    message: "Platform account credentials could not be decrypted",
  });
});
