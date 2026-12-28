import {
  insightWindow,
  platformEndpointSchema,
  platformOutcomeSchema,
  platformSchema,
  shiftDay,
  socialAccountStatusSchema,
} from "@tikhub/shared";
import { and, eq, gte, inArray, lt, max, ne, sql } from "drizzle-orm";
import { type Db, getDb } from "./client.js";
import {
  platformRequests as r,
  socialAccounts,
  youtubeSubscriptions,
} from "./schema/index.js";

const chunk = platformEndpointSchema.enum.video_chunk;
const { success, limited } = platformOutcomeSchema.enum;
type Window = ReturnType<typeof insightWindow>;

function period({ from, to }: Window) {
  return and(
    ne(r.endpoint, "oauth_callback"),
    gte(r.occurredAt, new Date(from)),
    lt(r.occurredAt, new Date(to)),
  );
}

function fields(window: Window) {
  const today = sql`${r.occurredAt} >= ${new Date(shiftDay(window.to, -1)).toISOString()}::timestamptz`;
  const api = sql`${today} and ${r.endpoint}<>${chunk}`;
  return {
    requests: sql<number | null>`nullif(count(*) filter(where ${api}),0)::int`,
    averageMs: sql<
      number | null
    >`round(avg(${r.elapsedMs}) filter(where ${api}))::int`,
    limited: sql<
      number | null
    >`sum(case when ${r.outcome}=${limited} then 1 else 0 end) filter(where ${api})::int`,
    chunks: sql<
      number | null
    >`sum(case when ${r.endpoint}=${chunk} then 1 else 0 end) filter(where ${today})::int`,
    lastSuccessAt: sql<
      string | null
    >`max(${r.occurredAt}) filter(where ${r.outcome}=${success} and ${r.endpoint}<>${chunk})`.mapWith(
      (value) => new Date(value).toISOString(),
    ),
  };
}
export const missingTraffic = {
  requests: null,
  averageMs: null,
  limited: null,
  chunks: null,
  lastSuccessAt: null,
};

export async function siteTraffic(db: Db = getDb()) {
  const window = insightWindow({}, 1, true);
  const rows = await db
    .select({ platform: r.platform, requests: fields(window).requests })
    .from(r)
    .where(period(window))
    .groupBy(r.platform);
  return new Map(rows.map(({ platform, ...traffic }) => [platform, traffic]));
}

export async function accountTraffic(
  owner: string | null,
  ids: string[],
  db: Db = getDb(),
) {
  const window = insightWindow({}, 7, true);
  if (!ids.length) return new Map<string, typeof missingTraffic>();
  const rows = await db
    .select({ id: socialAccounts.id, ...fields(window) })
    .from(r)
    .innerJoin(
      socialAccounts,
      and(
        eq(r.socialAccountId, socialAccounts.id),
        eq(r.platform, socialAccounts.platform),
      ),
    )
    .where(
      and(
        owner === null ? undefined : eq(socialAccounts.userId, owner),
        inArray(socialAccounts.id, ids),
        period(window),
      ),
    )
    .groupBy(socialAccounts.id);
  return new Map(rows.map(({ id, ...traffic }) => [id, traffic]));
}

export async function youtubeWebhookMetrics(db: Db = getDb()) {
  const yt = youtubeSubscriptions;
  const valid = sql`${yt.expiresAt} > now()`;
  const [row] = await db
    .select({
      pending: sql<number>`count(*) filter(where ${yt.expiresAt} is null and ${yt.pendingUntil} > now())::int`,
      expired: sql<number>`count(*) filter(where ${yt.expiresAt} <= now() or (${yt.expiresAt} is null and ${yt.pendingUntil} <= now()))::int`,
      waiting: sql<number>`count(*) filter(where ${valid} and ${yt.lastReceivedAt} is null)::int`,
      receiving: sql<number>`count(*) filter(where ${valid} and ${yt.lastReceivedAt} is not null)::int`,
      unsubscribed: sql<number>`count(*) filter(where ${yt.socialAccountId} is null)::int`,
      last: max(yt.lastReceivedAt),
    })
    .from(socialAccounts)
    .leftJoin(
      yt,
      and(
        eq(yt.socialAccountId, socialAccounts.id),
        eq(yt.channelId, socialAccounts.platformAccountId),
      ),
    )
    .where(
      and(
        eq(socialAccounts.platform, platformSchema.enum.youtube),
        eq(socialAccounts.status, socialAccountStatusSchema.enum.active),
      ),
    );
  return {
    pending: row?.pending ?? 0,
    expired: row?.expired ?? 0,
    waiting: row?.waiting ?? 0,
    receiving: row?.receiving ?? 0,
    unsubscribed: row?.unsubscribed ?? 0,
    lastReceivedAt: row?.last?.toISOString() ?? null,
  };
}
