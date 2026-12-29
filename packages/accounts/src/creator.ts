import { type Db, platformRecorder, socialAccounts } from "@tikhub/db";
import {
  observePlatformRequests,
  PlatformRequestError,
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
import { createLogger, decryptSecret } from "@tikhub/shared/server";
import { and, eq } from "drizzle-orm";
import { platformClientFor } from "./platform-oauth.js";
import { rotateAccountToken, tokenUsable } from "./token.js";

const logger = createLogger({ service: "accounts-creator" });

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
  try {
    return await observePlatformRequests(
      platformRecorder(db, platform, account.id),
      async () => {
        const current = tokenUsable(account)
          ? account
          : await db.transaction(async (tx) => {
              // Serialize refresh rotation with the Worker, but release the row before creator_info.
              const [locked] = await tx
                .select()
                .from(table)
                .where(where)
                .for("update");
              const a = check(locked);
              if (tokenUsable(a)) return a;
              if (!a.refreshTokenEncrypted)
                throw new ApiFailure(
                  ERROR_CODES.OAUTH_FAILED,
                  "Reauthorization required",
                );
              const rotated = await rotateAccountToken(tx, a, {
                master,
                client: await platformClientFor(platform, {
                  db,
                  master,
                  siteOrigin,
                }),
              });
              return rotated.account;
            });
        const resolved = check(current);
        let accessToken: string;
        try {
          accessToken = decryptSecret(resolved.accessTokenEncrypted, master);
        } catch (err) {
          logger.error(
            { err, accountId: resolved.id, platform },
            "Platform account credentials could not be decrypted",
          );
          throw new ApiFailure(
            ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
            "Platform account credentials could not be decrypted",
          );
        }
        return await queryCreator(accessToken);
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
