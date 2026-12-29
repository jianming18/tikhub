import {
  clearUnauthorizedInsights,
  socialAccounts,
  type Transaction,
} from "@tikhub/db";
import { platformAdapters } from "@tikhub/platforms";
import { ApiFailure, ERROR_CODES, platformSchema } from "@tikhub/shared";
import {
  createLogger,
  decryptSecret,
  encryptSecret,
} from "@tikhub/shared/server";
import { eq } from "drizzle-orm";

const logger = createLogger({ service: "accounts-token" });

type Account = typeof socialAccounts.$inferSelect;

export function tokenUsable(
  account: Pick<Account, "tokenExpiresAt">,
  now = Date.now(),
) {
  return (
    !account.tokenExpiresAt || account.tokenExpiresAt.getTime() > now + 60_000
  );
}

export async function rotateAccountToken(
  tx: Transaction,
  account: Account,
  deps: {
    master: string;
    client: { clientId: string; clientSecret: string };
    now?: Date;
  },
) {
  if (!account.refreshTokenEncrypted)
    throw new Error("Refresh token is missing");
  let refreshToken: string;
  try {
    refreshToken = decryptSecret(account.refreshTokenEncrypted, deps.master);
  } catch (err) {
    logger.error(
      { err, accountId: account.id, platform: account.platform },
      "Platform account credentials could not be decrypted",
    );
    throw new ApiFailure(
      ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
      "Platform account credentials could not be decrypted",
    );
  }
  const tokens = await platformAdapters[account.platform].refresh(
    deps.client,
    refreshToken,
  );
  const scopes = tokens.grantedScopes ?? account.grantedScopes;
  if (tokens.grantedScopes)
    await clearUnauthorizedInsights(tx, account, tokens.grantedScopes);
  const encrypted = encryptSecret(tokens.accessToken, deps.master);
  const now = deps.now ?? new Date();
  const [updated] = await tx
    .update(socialAccounts)
    .set({
      accessTokenEncrypted: encrypted,
      refreshTokenEncrypted: tokens.refreshToken
        ? encryptSecret(tokens.refreshToken, deps.master)
        : account.refreshTokenEncrypted,
      grantedScopes: scopes,
      videoCursor:
        tokens.grantedScopes &&
        account.platform === platformSchema.enum.tiktok &&
        !tokens.grantedScopes.includes("video.list")
          ? null
          : account.videoCursor,
      tokenExpiresAt: new Date(now.getTime() + tokens.expiresIn * 1000),
      updatedAt: now,
    })
    .where(eq(socialAccounts.id, account.id))
    .returning();
  return { account: updated, token: tokens.accessToken, scopes, encrypted };
}
