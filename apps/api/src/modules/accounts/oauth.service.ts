import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { Injectable } from "@nestjs/common";
import { checkSavedPlatform, platformClientFor } from "@tikhub/accounts";
import {
  accountUsage,
  clearUnauthorizedInsights,
  enqueue,
  jobType,
  lockUser,
  platformRecorder,
  type Reader,
  saveAccountSnapshot,
  socialAccounts,
  syncKey,
  userTier,
  youtubeRevocationPending,
} from "@tikhub/db";
import { observePlatformRequests, platformAdapters } from "@tikhub/platforms";
import {
  ApiFailure,
  ERROR_CODES,
  type Platform,
  platformSchema,
  socialAccountStatusSchema,
} from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { DatabaseService } from "../../common/database.service.js";
import { PlatformGateService } from "../../common/platform-gate.service.js";
import { getApiEnv } from "../../config/env.js";
import { SessionService } from "../auth/session.service.js";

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

function equal(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

@Injectable()
export class OAuthService {
  constructor(
    private readonly database: DatabaseService,
    private readonly sessions: SessionService,
    private readonly platformGate: PlatformGateService,
  ) {}

  private digest(purpose: string, text: string) {
    return createHmac("sha256", getApiEnv().BETTER_AUTH_SECRET)
      .update(purpose)
      .update(":")
      .update(text)
      .digest("base64url");
  }

  private platformDeps() {
    return {
      db: this.database.getDb(),
      master: getApiEnv().ENCRYPTION_MASTER_KEY,
      siteOrigin: () => this.sessions.siteOrigin(),
    };
  }

  private redirect(url: URL) {
    return new Response(null, {
      status: 303,
      headers: {
        Location: url.href,
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  }

  private setCookie(
    response: Response,
    platform: Platform,
    value: string,
    maxAge: number,
    origin: string,
  ) {
    const parts = [
      `${cookieName(platform)}=${value}`,
      `Path=${pathFor(platform)}`,
    ];
    if (maxAge > 0)
      parts.push(
        `Expires=${new Date(Date.now() + maxAge * 1000).toUTCString()}`,
      );
    parts.push(`Max-Age=${maxAge}`);
    if (origin.startsWith("https:")) parts.push("Secure");
    parts.push("HttpOnly", "SameSite=lax");
    response.headers.append("Set-Cookie", parts.join("; "));
  }

  checkSavedPlatform(platform: Platform) {
    return checkSavedPlatform(platform, this.platformDeps());
  }

  private async ensureSlot(db: Reader, owner: string, tierId: string | null) {
    if (tierId === null) return;
    const tier = await userTier(db, tierId);
    if ((await accountUsage(db, owner)) >= tier.maxAccounts) {
      throw new ApiFailure(
        ERROR_CODES.ACCOUNT_LIMIT_EXCEEDED,
        "Connected account limit exceeded",
      );
    }
  }

  private findAccount(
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

  async start(
    owner: string,
    platform: Platform,
    accountId: string | undefined,
    json: boolean,
  ) {
    const db = this.database.getDb();
    await db.transaction(async (tx) => {
      const user = await lockUser(tx, owner);
      if (accountId) {
        if (!(await this.findAccount(tx, owner, platform, accountId)).length) {
          throw new ApiFailure(
            ERROR_CODES.NOT_FOUND,
            "Platform account was not found",
          );
        }
      } else await this.ensureSlot(tx, owner, user.tierId);
    });
    const client = await platformClientFor(platform, this.platformDeps());
    const payload = Buffer.from(
      JSON.stringify({
        owner,
        platform,
        accountId,
        expires: Date.now() + lifetime * 1000,
        nonce: randomBytes(24).toString("base64url"),
      }),
    ).toString("base64url");
    const state = `${payload}.${this.digest("state", payload)}`;
    const challenge = createHash("sha256")
      .update(this.digest("pkce", state))
      .digest("base64url");
    const authorizeUrl = platformAdapters[platform].authorize(
      client,
      state,
      challenge,
    );
    const response = json
      ? Response.json(
          { ok: true, data: { authorizeUrl: authorizeUrl.href } },
          {
            headers: { "Cache-Control": "private, no-store", Vary: "Accept" },
          },
        )
      : this.redirect(authorizeUrl);
    this.setCookie(
      response,
      platform,
      state,
      lifetime,
      new URL(client.redirectUri).origin,
    );
    return response;
  }

  private readState(request: Request, owner: string, platform: Platform) {
    const query = new URL(request.url).searchParams;
    const state = query.get("state");
    const code = query.get("code");
    const cookie = request.headers
      .get("cookie")
      ?.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${cookieName(platform)}=`))
      ?.slice(cookieName(platform).length + 1);
    if (
      !code ||
      !state ||
      !cookie ||
      query.has("error") ||
      !equal(cookie, state)
    )
      throw failure();
    const [payload, signature, extra] = state.split(".");
    if (
      !payload ||
      !signature ||
      extra !== undefined ||
      !equal(signature, this.digest("state", payload))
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

  async finish(request: Request, owner: string, platform: Platform) {
    const db = this.database.getDb();
    const url = new URL("/accounts", await this.sessions.siteOrigin());
    let recorded = false;
    try {
      const { state, code, accountId } = this.readState(
        request,
        owner,
        platform,
      );
      const client = await platformClientFor(platform, this.platformDeps());
      const [target] = accountId
        ? await this.findAccount(db, owner, platform, accountId)
        : [];
      if (accountId && !target) throw failure();
      const adapter = platformAdapters[platform];
      const { tokens, identity } = await observePlatformRequests(
        async (samples) => {
          await platformRecorder(db, platform, target?.id ?? null)(samples);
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
              this.digest("pkce", state),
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
        this.platformGate.forPlatform(platform),
      );
      if (target && identity.platformAccountId !== target.platformAccountId)
        throw failure();

      const connectedId = await db.transaction(async (tx) => {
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
          await this.ensureSlot(tx, owner, user.tierId);
        }
        const now = new Date();
        const master = getApiEnv().ENCRYPTION_MASTER_KEY;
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
              : new Date(
                  now.getTime() + (12 * 60 + Math.random() * 60) * 60_000,
                ),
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
          db,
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
    const response = this.redirect(url);
    this.setCookie(response, platform, "", 0, await this.sessions.siteOrigin());
    return response;
  }
}
