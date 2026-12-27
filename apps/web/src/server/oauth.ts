import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import {
  clearUnauthorizedInsights,
  enqueue,
  jobType,
  platformRecorder,
  saveAccountSnapshot,
  socialAccounts,
  syncKey,
  youtubeRevocationPending,
} from "@tikhub/db";
import { observePlatformRequests, platformAdapters } from "@tikhub/platforms";
import {
  ERROR_CODES,
  type Platform,
  platformSchema,
  platformSettingsInputSchema,
  socialAccountStatusSchema,
} from "@tikhub/shared";
import { decryptJson, encryptSecret } from "@tikhub/shared/server";
import { and, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authRuntime } from "./auth";
import { readSetting, webDb } from "./database";
import { getWebEnv } from "./env";
import { ApiFailure } from "./http";
import { webPlatformGate } from "./platform-gate";
import { accountUsage, lockUser, type Reader, userTier } from "./quota";

const lifetime = 600;
const stateSchema = z.object({
  owner: z.string(),
  platform: platformSchema,
  accountId: z.string().optional(),
  expires: z.number(),
  nonce: z.string(),
});
const failure = () =>
  new ApiFailure(
    ERROR_CODES.OAUTH_FAILED,
    "Platform authorization could not be completed",
  );
const pathFor = (platform: Platform) =>
  `/api/accounts/oauth/${platform}/callback`;
const cookieName = (platform: Platform) => `tikhub_oauth_${platform}`;

const digest = (purpose: string, text: string) =>
  createHmac("sha256", getWebEnv().BETTER_AUTH_SECRET)
    .update(purpose)
    .update(":")
    .update(text)
    .digest("base64url");

function equal(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function redirect(url: URL) {
  return NextResponse.redirect(url, {
    status: 303,
    headers: {
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function setCookie(
  response: NextResponse,
  platform: Platform,
  value: string,
  maxAge: number,
  origin: string,
) {
  response.cookies.set(cookieName(platform), value, {
    path: pathFor(platform),
    maxAge,
    httpOnly: true,
    sameSite: "lax",
    secure: origin.startsWith("https:"),
  });
}

export async function checkSavedPlatform(platform: Platform) {
  await clientFor(platform);
  return null;
}

export async function clientFor(platform: Platform) {
  const setting = await readSetting(`platform_${platform}`);
  const parsed = platformSettingsInputSchema
    .omit({ clientSecret: true })
    .safeParse(setting?.valueJson);
  if (parsed.success && parsed.data.clientId && setting?.secretsEncrypted) {
    try {
      const { clientSecret } = decryptJson(
        setting.secretsEncrypted,
        getWebEnv().ENCRYPTION_MASTER_KEY,
      );
      if (typeof clientSecret === "string" && clientSecret.trim()) {
        return {
          clientId: parsed.data.clientId,
          clientSecret,
          redirectUri: new URL(
            pathFor(platform),
            await authRuntime.siteOrigin(),
          ).href,
        };
      }
    } catch {
      // Invalid stored credentials are treated as incomplete configuration.
    }
  }
  throw new ApiFailure(
    ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
    "Platform OAuth credentials are missing",
  );
}

async function ensureSlot(db: Reader, owner: string, tierId: string | null) {
  if (tierId === null) return;
  const tier = await userTier(db, tierId);
  if ((await accountUsage(db, owner)) >= tier.maxAccounts) {
    throw new ApiFailure(
      ERROR_CODES.ACCOUNT_LIMIT_EXCEEDED,
      "Connected account limit exceeded",
    );
  }
}

function findAccount(
  db: Reader,
  owner: string,
  platform: Platform,
  accountId: string,
) {
  return db
    .select()
    .from(socialAccounts)
    .where(
      and(
        eq(socialAccounts.userId, owner),
        eq(socialAccounts.platform, platform),
        eq(socialAccounts.id, accountId),
      ),
    );
}

export async function startOAuth(
  owner: string,
  platform: Platform,
  accountId: string | undefined,
  json: boolean,
) {
  await webDb().transaction(async (tx) => {
    const user = await lockUser(tx, owner);
    if (accountId) {
      if (!(await findAccount(tx, owner, platform, accountId)).length) {
        throw new ApiFailure(
          ERROR_CODES.NOT_FOUND,
          "Platform account was not found",
        );
      }
    } else await ensureSlot(tx, owner, user.tierId);
  });
  const client = await clientFor(platform);
  const payload = Buffer.from(
    JSON.stringify({
      owner,
      platform,
      accountId,
      expires: Date.now() + lifetime * 1000,
      nonce: randomBytes(24).toString("base64url"),
    }),
  ).toString("base64url");
  const state = `${payload}.${digest("state", payload)}`;
  const challenge = createHash("sha256")
    .update(digest("pkce", state))
    .digest("base64url");
  const authorizeUrl = platformAdapters[platform].authorize(
    client,
    state,
    challenge,
  );
  const response = json
    ? NextResponse.json(
        { ok: true, data: { authorizeUrl: authorizeUrl.href } },
        {
          headers: { "Cache-Control": "private, no-store", Vary: "Accept" },
        },
      )
    : redirect(authorizeUrl);
  setCookie(
    response,
    platform,
    state,
    lifetime,
    new URL(client.redirectUri).origin,
  );
  return response;
}

function readState(request: Request, owner: string, platform: Platform) {
  const query = new URL(request.url).searchParams;
  const state = query.get("state");
  const code = query.get("code");
  const cookie = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName(platform)}=`))
    ?.slice(cookieName(platform).length + 1);
  if (!code || !state || !cookie || query.has("error") || !equal(cookie, state))
    throw failure();
  const [payload, signature, extra] = state.split(".");
  if (
    !payload ||
    !signature ||
    extra !== undefined ||
    !equal(signature, digest("state", payload))
  )
    throw failure();
  try {
    const parsed = stateSchema.parse(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
    );
    if (
      parsed.owner !== owner ||
      parsed.platform !== platform ||
      parsed.expires <= Date.now()
    )
      throw failure();
    return { state, code, accountId: parsed.accountId };
  } catch {
    throw failure();
  }
}

export async function finishOAuth(
  request: Request,
  owner: string,
  platform: Platform,
) {
  const url = new URL("/accounts", await authRuntime.siteOrigin());
  let recorded = false;
  try {
    const { state, code, accountId } = readState(request, owner, platform);
    const client = await clientFor(platform);
    const [target] = accountId
      ? await findAccount(webDb(), owner, platform, accountId)
      : [];
    if (accountId && !target) throw failure();
    const adapter = platformAdapters[platform];
    const { tokens, identity } = await observePlatformRequests(
      async (samples) => {
        await platformRecorder(webDb(), platform, target?.id ?? null)(samples);
        recorded = samples.some(
          (s) =>
            s.outcome === "limited" ||
            s.outcome === "auth_error" ||
            (s.endpoint === "oauth_token" && s.outcome !== "success"),
        );
      },
      async () => {
        try {
          const tokens = await adapter.exchange(
            client,
            code,
            digest("pkce", state),
          );
          return {
            tokens,
            identity: await adapter.identity(
              tokens.accessToken,
              target?.platformAccountId,
              tokens.grantedScopes,
            ),
          };
        } catch (error) {
          if (error instanceof ApiFailure) throw error;
          throw failure();
        }
      },
      webPlatformGate(platform),
    );
    if (target && identity.platformAccountId !== target.platformAccountId)
      throw failure();

    const connectedId = await webDb().transaction(async (tx) => {
      const user = await lockUser(tx, owner);
      const [existing] = await tx
        .select()
        .from(socialAccounts)
        .where(
          and(
            eq(socialAccounts.userId, owner),
            eq(socialAccounts.platform, platform),
            eq(socialAccounts.platformAccountId, identity.platformAccountId),
          ),
        )
        .for("update");
      if (accountId && existing?.id !== accountId) throw failure();
      if (
        platform === platformSchema.enum.youtube &&
        (await youtubeRevocationPending(tx, identity.platformAccountId))
      )
        throw new ApiFailure(
          ERROR_CODES.OAUTH_REVOCATION_PENDING,
          "Channel revocation is pending",
        );
      if (
        !existing ||
        existing.status === socialAccountStatusSchema.enum.disconnected
      ) {
        await ensureSlot(tx, owner, user.tierId);
      }
      const now = new Date();
      const master = getWebEnv().ENCRYPTION_MASTER_KEY;
      const metrics = {
        followerCount:
          identity.followerCount === null
            ? null
            : BigInt(identity.followerCount),
        totalViews:
          identity.totalViews === null ? null : BigInt(identity.totalViews),
        totalLikes:
          identity.totalLikes === null ? null : BigInt(identity.totalLikes),
        videoCount:
          identity.videoCount === null ? null : BigInt(identity.videoCount),
      };
      const resume =
        !existing?.paused &&
        (!existing ||
          existing.status !== socialAccountStatusSchema.enum.active);
      if (existing)
        await clearUnauthorizedInsights(tx, existing, tokens.grantedScopes);
      const values = {
        ...identity,
        ...metrics,
        status: socialAccountStatusSchema.enum.active,
        accessTokenEncrypted: encryptSecret(tokens.accessToken, master),
        refreshTokenEncrypted: tokens.refreshToken
          ? encryptSecret(tokens.refreshToken, master)
          : (existing?.refreshTokenEncrypted ?? null),
        grantedScopes: tokens.grantedScopes,
        tokenExpiresAt: new Date(now.getTime() + tokens.expiresIn * 1000),
        videoCursor: null,
        nextAuthorizationCheckAt:
          platform === platformSchema.enum.youtube
            ? sql`now()+interval '1 day'`
            : sql`now()+interval '25 days'`,
        lastSyncFailedAt: null,
        lastSyncedAt: resume ? null : now,
        nextSyncAt: existing?.paused
          ? null
          : resume
            ? now
            : new Date(now.getTime() + (12 * 60 + Math.random() * 60) * 60_000),
        lastSyncError: null,
        updatedAt: now,
      };
      const id = existing?.id ?? randomUUID();
      if (existing)
        await tx
          .update(socialAccounts)
          .set(values)
          .where(eq(socialAccounts.id, id));
      else
        await tx
          .insert(socialAccounts)
          .values({ ...values, id, userId: owner, platform });
      await saveAccountSnapshot(tx, id, now, metrics);
      if (resume)
        await enqueue(tx, {
          type: jobType.sync_account,
          dedupeKey: syncKey(id),
          payload: { socialAccountId: id, userId: owner },
          runAt: now,
        });
      return id;
    });
    url.searchParams.set("account", connectedId);
  } catch (error) {
    if (!(error instanceof ApiFailure)) throw error;
    if (!recorded && error.code === ERROR_CODES.OAUTH_FAILED) {
      await platformRecorder(
        webDb(),
        platform,
        null,
      )([
        {
          id: randomUUID(),
          occurredAt: new Date(),
          endpoint: "oauth_callback",
          outcome: "auth_error",
          elapsedMs: 0,
        },
      ]).catch(() => undefined);
    }
    url.searchParams.set("oauthError", error.code);
  }
  const response = redirect(url);
  setCookie(response, platform, "", 0, await authRuntime.siteOrigin());
  return response;
}
