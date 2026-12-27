import {
  clearUnauthorizedInsights,
  type Db,
  jobState,
  jobType,
  saveAccountSnapshot,
  socialAccounts,
  systemSettings,
  type Transaction,
  users,
  youtubeDailyReports,
} from "@tikhub/db";
import {
  fetchYoutubeDays,
  PlatformRequestError,
  platformAdapters,
} from "@tikhub/platforms";
import {
  platformSchema,
  schedulerRuntimeSchema,
  socialAccountStatusSchema,
  userStatusSchema,
  WORKER_FAILURE_CODES,
  youtubeAnalyticsScope,
} from "@tikhub/shared";
import {
  decryptJson,
  decryptSecret,
  encryptSecret,
} from "@tikhub/shared/server";
import { and, eq, sql } from "drizzle-orm";
import { observeAccountRequests } from "./platform-metrics.js";
import { type Job, payloadId, settle, withLease } from "./queue.js";
import { withRefreshLock } from "./redis.js";

import {
  collectAccountVideos,
  persistAccountVideos,
  persistFailedVideos,
} from "./video-insights.js";

type Account = typeof socialAccounts.$inferSelect;
const state = socialAccountStatusSchema.enum;

export class ReauthorizationRequired extends Error {}

function revoked(error: unknown): error is PlatformRequestError {
  return (
    error instanceof PlatformRequestError &&
    error.code !== "scope_not_authorized" &&
    error.code !== "invalid_client" &&
    (error.status === 401 ||
      error.code === "invalid_grant" ||
      error.code === "access_token_invalid")
  );
}

function currentToken(account: Account, master: string) {
  if (
    account.tokenExpiresAt &&
    account.tokenExpiresAt <= new Date(Date.now() + 60_000)
  )
    return undefined;
  return {
    canRefresh: !!account.refreshTokenEncrypted,
    token: decryptSecret(account.accessTokenEncrypted, master),
    scopes: account.grantedScopes,
    snapshot: eq(
      socialAccounts.accessTokenEncrypted,
      account.accessTokenEncrypted,
    ),
  };
}

async function tokenFor(db: Db, job: Job, account: Account, master: string) {
  const available = currentToken(account, master);
  if (available) return available;
  const refreshed = await withRefreshLock(account.id, (signal) =>
    withLease(db, job, async (tx) => {
      // Concurrent publish and sync jobs must serialize refresh-token rotation for this account.
      const [current] = await tx
        .select()
        .from(socialAccounts)
        .where(eq(socialAccounts.id, account.id))
        .for("update");
      if (!current || current.status !== state.active)
        throw new ReauthorizationRequired();
      const available = currentToken(current, master);
      if (available) return available;
      if (!current.refreshTokenEncrypted) throw new ReauthorizationRequired();
      const [setting] = await tx
        .select()
        .from(systemSettings)
        .where(eq(systemSettings.key, `platform_${current.platform}`));
      const clientId = setting?.valueJson.clientId;
      if (!setting?.secretsEncrypted || typeof clientId !== "string")
        throw new Error("Platform OAuth configuration is incomplete");
      const { clientSecret } = decryptJson(setting.secretsEncrypted, master);
      if (typeof clientSecret !== "string")
        throw new Error("Platform OAuth configuration is incomplete");
      signal.throwIfAborted();
      const tokens = await platformAdapters[current.platform].refresh(
        { clientId, clientSecret },
        decryptSecret(current.refreshTokenEncrypted, master),
      );
      const encrypted = encryptSecret(tokens.accessToken, master);
      if (tokens.grantedScopes)
        await clearUnauthorizedInsights(tx, current, tokens.grantedScopes);
      await tx
        .update(socialAccounts)
        .set({
          accessTokenEncrypted: encrypted,
          refreshTokenEncrypted: tokens.refreshToken
            ? encryptSecret(tokens.refreshToken, master)
            : current.refreshTokenEncrypted,
          grantedScopes: tokens.grantedScopes ?? current.grantedScopes,
          videoCursor:
            tokens.grantedScopes &&
            current.platform === platformSchema.enum.tiktok &&
            !tokens.grantedScopes.includes("video.list")
              ? null
              : current.videoCursor,
          tokenExpiresAt: new Date(Date.now() + tokens.expiresIn * 1000),
          updatedAt: new Date(),
        })
        .where(eq(socialAccounts.id, current.id));
      return {
        canRefresh: false,
        token: tokens.accessToken,
        scopes: tokens.grantedScopes ?? current.grantedScopes,
        snapshot: eq(socialAccounts.accessTokenEncrypted, encrypted),
      };
    }),
  );
  if (!refreshed) throw new Error("Task lease is unavailable");
  return refreshed;
}

export async function withAccountToken<T>(
  db: Db,
  job: Job,
  account: Account,
  master: string,
  run: (
    token: string,
    snapshot: ReturnType<typeof eq>,
    scopes: Account["grantedScopes"],
  ) => Promise<T>,
) {
  let snapshot = eq(
    socialAccounts.accessTokenEncrypted,
    account.accessTokenEncrypted,
  );
  let usedCachedToken = false;
  try {
    return await observeAccountRequests(db, account, async () => {
      const credential = await tokenFor(db, job, account, master);
      snapshot = credential.snapshot;
      usedCachedToken = credential.canRefresh;
      return run(credential.token, snapshot, credential.scopes);
    });
  } catch (error) {
    // A cached access token can expire early. Let the next read-only attempt rotate it under the account lock.
    if (
      job.type === jobType.sync_account &&
      usedCachedToken &&
      revoked(error) &&
      error.code !== "invalid_grant"
    ) {
      await withLease(db, job, (tx) =>
        tx
          .update(socialAccounts)
          .set({ tokenExpiresAt: new Date(0) })
          .where(
            and(
              eq(socialAccounts.id, account.id),
              eq(socialAccounts.status, state.active),
              snapshot,
            ),
          ),
      );
      throw error;
    }
    if (revoked(error) || error instanceof ReauthorizationRequired) {
      await withLease(db, job, async (tx) => {
        const [changed] = await tx
          .update(socialAccounts)
          .set({
            status: state.reauth_required,
            // Retain the binding key and user-authored settings, never reuse rejected credentials.
            accessTokenEncrypted: encryptSecret("", master),
            refreshTokenEncrypted: null,
            tokenExpiresAt: null,
            grantedScopes: null,
            videoCursor: null,
            platformProfile: null,
            username: "",
            displayName: "",
            avatarUrl: null,
            followerCount: null,
            totalViews: null,
            totalLikes: null,
            videoCount: null,
            lastSyncedAt: null,
            nextSyncAt: null,
            lastSyncError: WORKER_FAILURE_CODES.REAUTHORIZATION_REQUIRED,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(socialAccounts.id, account.id),
              eq(socialAccounts.status, state.active),
              snapshot,
            ),
          )
          .returning({ updatedAt: socialAccounts.updatedAt });
        if (changed) {
          await clearUnauthorizedInsights(tx, account, null, true);
        }
      });
      throw new ReauthorizationRequired();
    }
    throw error;
  }
}

export async function syncAccount(
  db: Db,
  job: Job,
  master: string,
  signal: AbortSignal,
) {
  const [account] = await db
    .select({ account: socialAccounts })
    .from(socialAccounts)
    .innerJoin(users, eq(users.id, socialAccounts.userId))
    .where(
      and(
        eq(socialAccounts.id, payloadId(job, "socialAccountId")),
        eq(socialAccounts.status, state.active),
        job.payload.authorizationOnly === true
          ? sql`(${users.status}=${userStatusSchema.enum.active} or ${socialAccounts.platform}=${platformSchema.enum.youtube})`
          : eq(users.status, userStatusSchema.enum.active),
      ),
    )
    .then((rows) => rows.map((row) => row.account));
  const [settings] = await db
    .select({ value: systemSettings.valueJson })
    .from(systemSettings)
    .where(eq(systemSettings.key, "scheduler"));
  const { syncIntervalHours, syncCooldownHours } = schedulerRuntimeSchema.parse(
    settings?.value ?? {},
  );
  const now = new Date();
  if (
    !account ||
    (account.paused && job.payload.authorizationOnly !== true) ||
    (job.payload.authorizationOnly !== true &&
      account.lastSyncedAt &&
      now.getTime() - account.lastSyncedAt.getTime() <
        syncCooldownHours * 3_600_000)
  ) {
    await withLease(db, job, async (tx) => {
      await settle(tx, job, jobState.succeeded);
    });
    return;
  }
  let attemptCredential = eq(
    socialAccounts.accessTokenEncrypted,
    account.accessTokenEncrypted,
  );
  try {
    await withAccountToken(
      db,
      job,
      account,
      master,
      async (token, snapshot, grantedScopes) => {
        attemptCredential = snapshot;
        signal.throwIfAborted();
        const {
          platformAccountId,
          platformProfile,
          username,
          displayName,
          avatarUrl,
          followerCount,
          totalViews,
          totalLikes,
          videoCount,
        } = await platformAdapters[account.platform].identity(
          token,
          account.platformAccountId,
          grantedScopes,
          signal,
        );
        if (platformAccountId !== account.platformAccountId)
          throw new Error("Platform account changed");
        signal.throwIfAborted();
        if (job.payload.authorizationOnly === true) {
          await withLease(db, job, async (tx) => {
            const [checked] = await tx
              .update(socialAccounts)
              .set({
                nextAuthorizationCheckAt:
                  account.platform === platformSchema.enum.youtube
                    ? sql`now()+interval '1 day'`
                    : sql`now()+interval '25 days'`,
              })
              .where(
                and(
                  eq(socialAccounts.id, account.id),
                  eq(socialAccounts.userId, account.userId),
                  eq(socialAccounts.status, state.active),
                  snapshot,
                ),
              )
              .returning({ id: socialAccounts.id });
            await settle(
              tx,
              job,
              checked ? jobState.succeeded : jobState.cancelled,
            );
          });
          return;
        }
        const exact = (value: number | null) =>
          value === null ? null : BigInt(value);
        const metrics = {
          followerCount: exact(followerCount),
          totalViews: exact(totalViews),
          totalLikes: exact(totalLikes),
          videoCount: exact(videoCount),
        };

        const videoAccount = {
          ...account,
          grantedScopes,
          platformProfile: platformProfile ?? null,
        };
        if (!(await syncVideos(db, job, videoAccount, token, snapshot, signal)))
          return;
        signal.throwIfAborted();
        const report =
          account.platform === platformSchema.enum.youtube &&
          grantedScopes?.includes(youtubeAnalyticsScope)
            ? await fetchYoutubeDays(token, platformAccountId, signal).catch(
                (error) => {
                  if (revoked(error)) throw error;
                  return null;
                },
              )
            : undefined;
        signal.throwIfAborted();
        await withLease(db, job, async (tx) => {
          const at = new Date();
          const changed = await tx
            .update(socialAccounts)
            .set({
              ...metrics,
              platformProfile,
              username,
              displayName,
              avatarUrl,
              nextAuthorizationCheckAt:
                account.platform === platformSchema.enum.youtube
                  ? sql`now()+interval '1 day'`
                  : sql`now()+interval '25 days'`,
              lastSyncedAt: at,
              lastSyncError: null,
              updatedAt: at,
              nextSyncAt: new Date(
                at.getTime() +
                  syncIntervalHours * 3_600_000 +
                  Math.floor(Math.random() * 3_600_000),
              ),
            })
            .where(
              and(
                eq(socialAccounts.id, account.id),
                eq(socialAccounts.status, state.active),
                eq(socialAccounts.paused, false),
                snapshot,
              ),
            )
            .returning({ id: socialAccounts.id });
          if (changed.length) {
            if (report?.length) {
              await saveReport(tx, account, report, at);
            }
            await saveAccountSnapshot(tx, account.id, at, metrics);
          }
          await settle(tx, job, jobState.succeeded);
        });
      },
    );
  } catch (error) {
    if (
      job.payload.authorizationOnly === true &&
      !(error instanceof ReauthorizationRequired)
    )
      throw error;
    await withLease(db, job, async (tx) => {
      const now = new Date();
      const revoked = error instanceof ReauthorizationRequired;
      const [changed] = await tx
        .update(socialAccounts)
        .set({
          lastSyncError: revoked
            ? WORKER_FAILURE_CODES.REAUTHORIZATION_REQUIRED
            : WORKER_FAILURE_CODES.PLATFORM_SYNC_FAILED,
          lastSyncFailedAt: now,
          nextSyncAt: revoked
            ? null
            : new Date(now.getTime() + syncCooldownHours * 3_600_000),
        })
        .where(
          and(
            eq(socialAccounts.id, account.id),
            eq(
              socialAccounts.status,
              revoked ? state.reauth_required : state.active,
            ),
            revoked
              ? undefined
              : and(eq(socialAccounts.paused, false), attemptCredential),
          ),
        )
        .returning({ id: socialAccounts.id });
      if (changed && !revoked) {
        await saveAccountSnapshot(
          tx,
          account.id,
          now,
          {
            followerCount: null,
            totalViews: null,
            totalLikes: null,
            videoCount: null,
          },
          true,
        );
        await persistFailedVideos(tx, account, now);
      }
      if (revoked)
        await settle(
          tx,
          job,
          jobState.failed,
          WORKER_FAILURE_CODES.REAUTHORIZATION_REQUIRED,
        );
    });
    if (!(error instanceof ReauthorizationRequired)) throw error;
  }
}

async function saveReport(
  tx: Transaction,
  account: Account,
  report: Awaited<ReturnType<typeof fetchYoutubeDays>>,
  at: Date,
) {
  const t = youtubeDailyReports;
  await tx
    .insert(t)
    .values(
      report.map((row) => ({
        ...row,
        socialAccountId: account.id,
        collectedAt: at,
      })),
    )
    .onConflictDoUpdate({
      target: [t.socialAccountId, t.reportDate],
      set: {
        views: sql`excluded.views`,
        minutes: sql`excluded.minutes`,
        gained: sql`excluded.gained`,
        lost: sql`excluded.lost`,
        likes: sql`excluded.likes`,
        comments: sql`excluded.comments`,
        shares: sql`excluded.shares`,
        collectedAt: at,
      },
    });
}

async function syncVideos(
  db: Db,
  job: Job,
  account: Account,
  token: string,
  snapshot: ReturnType<typeof eq>,
  signal: AbortSignal,
) {
  try {
    // Never hold the lease row or account lock over platform I/O. Recheck both before each idempotent page write.
    for await (const page of collectAccountVideos(db, account, token, signal)) {
      signal.throwIfAborted();
      const saved = await withLease(db, job, async (tx) => {
        const [current] = await tx
          .select({ id: socialAccounts.id })
          .from(socialAccounts)
          .where(
            and(
              eq(socialAccounts.id, account.id),
              eq(socialAccounts.status, state.active),
              snapshot,
            ),
          )
          .for("update");
        if (!current) {
          await settle(tx, job, jobState.cancelled);
          return false;
        }
        await persistAccountVideos(tx, account, page);
        if (page.nextCursor !== undefined)
          await tx
            .update(socialAccounts)
            .set({ videoCursor: page.nextCursor })
            .where(eq(socialAccounts.id, account.id));
        return true;
      });
      if (!saved) return false;
    }
    return true;
  } catch (error) {
    // video.list can be withdrawn independently of profile and publishing access.
    if (
      account.platform !== platformSchema.enum.tiktok ||
      !(error instanceof PlatformRequestError) ||
      error.code !== "scope_not_authorized"
    )
      throw error;
    const scopes =
      account.grantedScopes?.filter((scope) => scope !== "video.list") ?? null;
    return withLease(db, job, async (tx) => {
      const [current] = await tx
        .update(socialAccounts)
        .set({ grantedScopes: scopes, videoCursor: null })
        .where(
          and(
            eq(socialAccounts.userId, account.userId),
            eq(socialAccounts.id, account.id),
            eq(socialAccounts.status, state.active),
            snapshot,
          ),
        )
        .returning({ id: socialAccounts.id });
      if (!current) {
        await settle(tx, job, jobState.cancelled);
        return false;
      }
      await clearUnauthorizedInsights(tx, account, scopes);
      return true;
    });
  }
}
