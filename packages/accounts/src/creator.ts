import {
  clearUnauthorizedInsights,
  type Db,
  platformRecorder,
  socialAccounts,
} from "@tikhub/db";
import {
  observePlatformRequests,
  PlatformRequestError,
  platformAdapters,
  queryCreator,
} from "@tikhub/platforms";
import {
  ApiFailure,
  canUpload,
  ERROR_CODES,
  type Platform,
  type PlatformSample,
  platformSchema,
  socialAccountStatusSchema,
} from "@tikhub/shared";
import { decryptSecret, encryptSecret } from "@tikhub/shared/server";
import { and, eq } from "drizzle-orm";
import { platformClientFor } from "./platform-oauth.js";

export type PlatformGate = (
  platform: Platform,
) => (
  endpoint: PlatformSample["endpoint"],
  signal?: AbortSignal,
) => Promise<void>;

const platform = platformSchema.enum.tiktok;
const table = socialAccounts;

function check(account: typeof table.$inferSelect | undefined) {
  if (!account)
    throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Account not found");
  if (
    account.paused ||
    account.status !== socialAccountStatusSchema.enum.active ||
    !canUpload(platform, account.grantedScopes)
  )
    throw new ApiFailure(
      ERROR_CODES.INVALID_STATE_TRANSITION,
      "TikTok publishing permission required",
    );
  return account;
}

export async function creatorFor(
  db: Db,
  owner: string,
  id: string,
  deps: {
    master: string;
    gate: PlatformGate;
    siteOrigin: () => Promise<string>;
  },
) {
  const { master, gate, siteOrigin } = deps;
  const where = and(
    eq(table.id, id),
    eq(table.userId, owner),
    eq(table.platform, platform),
  );
  const [row] = await db.select().from(table).where(where);
  const account = check(row);
  const valid = (a: typeof account) =>
    !a.tokenExpiresAt || a.tokenExpiresAt.getTime() > Date.now() + 60000;
  try {
    return await observePlatformRequests(
      platformRecorder(db, platform, account.id),
      async () => {
        const current = valid(account)
          ? account
          : await db.transaction(async (tx) => {
              // Serialize refresh rotation with the Worker, but release the row before creator_info.
              const [locked] = await tx
                .select()
                .from(table)
                .where(where)
                .for("update");
              const a = check(locked);
              if (valid(a)) return a;
              if (!a.refreshTokenEncrypted)
                throw new ApiFailure(
                  ERROR_CODES.OAUTH_FAILED,
                  "Reauthorization required",
                );
              const tokens = await platformAdapters[platform].refresh(
                await platformClientFor(platform, { db, master, siteOrigin }),
                decryptSecret(a.refreshTokenEncrypted, master),
              );
              const scopes = tokens.grantedScopes ?? a.grantedScopes;
              await clearUnauthorizedInsights(tx, a, scopes);
              const [updated] = await tx
                .update(table)
                .set({
                  accessTokenEncrypted: encryptSecret(
                    tokens.accessToken,
                    master,
                  ),
                  refreshTokenEncrypted: tokens.refreshToken
                    ? encryptSecret(tokens.refreshToken, master)
                    : a.refreshTokenEncrypted,
                  grantedScopes: scopes,
                  tokenExpiresAt: new Date(
                    Date.now() + tokens.expiresIn * 1000,
                  ),
                  updatedAt: new Date(),
                  videoCursor: scopes?.includes("video.list")
                    ? a.videoCursor
                    : null,
                })
                .where(where)
                .returning();
              return updated;
            });
        return await queryCreator(
          decryptSecret(check(current).accessTokenEncrypted, master),
        );
      },
      gate(platform),
    );
  } catch (error) {
    if (error instanceof ApiFailure) throw error;
    if (error instanceof PlatformRequestError && error.status === 429)
      throw new ApiFailure(
        ERROR_CODES.RATE_LIMITED,
        "Creator query rate limit",
      );
    throw new ApiFailure(
      ERROR_CODES.OAUTH_FAILED,
      "Creator permissions unavailable",
    );
  }
}
