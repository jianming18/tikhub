import { recordMetricEvents, sessions, users } from "@tikhub/db";
import {
  ERROR_CODES,
  type ProfileUser,
  userRoleSchema,
  userStatusSchema,
  utcDay,
} from "@tikhub/shared";
import { and, eq, gt, isNull, lt, or } from "drizzle-orm";
import { headers } from "next/headers";
import { cache } from "react";
import { getAuth } from "./auth";
import { webDb } from "./database";
import { ApiFailure } from "./http";

import { needsPolicyConsent } from "./policy-record";
import { authOrigin } from "./site";

const activityInterval = 5 * 60 * 1000;

type Authorize = (
  user: ProfileUser,
  consentRequired: boolean,
) => void | Promise<void>;

async function readSession(requestHeaders: Headers, authorize?: Authorize) {
  const session = await getAuth(
    false,
    await authOrigin(requestHeaders),
  ).api.getSession({ headers: requestHeaders });
  if (!session) return null;

  const db = webDb();
  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      status: users.status,
      role: users.role,
      termsVersion: users.termsVersion,
      privacyVersion: users.privacyVersion,
      policiesAcceptedAt: users.policiesAcceptedAt,
      lastActiveAt: users.lastActiveAt,
      sessionActivity: sessions.updatedAt,
    })
    .from(users)
    .innerJoin(sessions, eq(sessions.userId, users.id))
    .where(
      and(
        eq(users.id, session.user.id),
        eq(sessions.id, session.session.id),
        eq(sessions.token, session.session.token),
        gt(sessions.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!user) return null;
  if (user.status === userStatusSchema.enum.disabled) {
    throw new ApiFailure(ERROR_CODES.USER_DISABLED, "User account is disabled");
  }

  const {
    lastActiveAt,
    sessionActivity,
    termsVersion,
    privacyVersion,
    policiesAcceptedAt,
    ...profile
  } = user;
  const consentRequired =
    user.role === userRoleSchema.enum.user &&
    needsPolicyConsent({ termsVersion, privacyVersion, policiesAcceptedAt });
  await authorize?.(profile, consentRequired);
  if (consentRequired) return { user: profile, consentRequired };
  const now = new Date();
  const cutoff = new Date(now.getTime() - activityInterval);
  if (sessionActivity < cutoff) {
    await db
      .update(sessions)
      .set({ updatedAt: now })
      .where(
        and(
          eq(sessions.id, session.session.id),
          eq(sessions.userId, user.id),
          gt(sessions.expiresAt, now),
          lt(sessions.updatedAt, cutoff),
        ),
      );
  }
  if (!lastActiveAt || lastActiveAt < cutoff) {
    await db
      .update(users)
      .set({ lastActiveAt: now })
      .where(
        and(
          eq(users.id, user.id),
          eq(users.status, userStatusSchema.enum.active),
          or(isNull(users.lastActiveAt), lt(users.lastActiveAt, cutoff)),
        ),
      );
  }
  if (user.role === userRoleSchema.enum.user) {
    await recordMetricEvents(db, [
      {
        metric: "active_user",
        eventKey: `${utcDay(now)}:${user.id}`,
        dimensionKey: "user",
        occurredAt: now,
        value: 1n,
      },
    ]);
  }
  return { user: profile, consentRequired };
}

export const readCurrentSession = cache(async () =>
  readSession(await headers()),
);

export async function getSessionUser(
  requestHeaders?: Headers,
  authorize?: Authorize,
) {
  const session = requestHeaders
    ? await readSession(requestHeaders, authorize)
    : await readCurrentSession();
  return session?.user ?? null;
}

export async function requireUser(
  requestHeaders?: Headers,
  options?: { authorize: Authorize },
) {
  const session = requestHeaders
    ? await readSession(requestHeaders, options?.authorize)
    : await readCurrentSession();
  if (!session)
    throw new ApiFailure(ERROR_CODES.UNAUTHORIZED, "A session is required");
  return session.user;
}

export async function requireAdmin(requestHeaders?: Headers) {
  const user = await requireUser(requestHeaders);
  if (user.role !== userRoleSchema.enum.admin) {
    throw new ApiFailure(
      ERROR_CODES.FORBIDDEN,
      "Administrator access required",
    );
  }
  return user;
}
