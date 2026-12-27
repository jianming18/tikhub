import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import {
  type Db,
  adminMetricEvents as events,
  recordMetricEvents,
} from "@tikhub/db";
import {
  adminAlertTypeSchema,
  type Platform,
  platformSchema,
  webhookOutcomeSchema,
  webhookProcessingSchema,
} from "@tikhub/shared";
import { and, eq, gte, lt, sql } from "drizzle-orm";

const minute = 60000;
const windowMinutes = 5;
const bucket = (ms: number) => Math.floor(ms / minute);
const auth = adminAlertTypeSchema.enum.auth_rate_limited;
const webhook = "webhook_post";
type Outcome = (typeof webhookOutcomeSchema.options)[number];

@Injectable()
export class RequestSamplesService {
  private state?: {
    id: string;
    firstFullMinute: number;
    counts: Map<number, Map<string, number>>;
  };

  startRequestSampling(now: number) {
    this.state ??= {
      id: randomUUID(),
      firstFullMinute: Math.ceil(now / minute),
      counts: new Map(),
    };
    return this.state;
  }

  private increment(key: string, now: number) {
    const state = this.startRequestSampling(now);
    const current = bucket(now);
    for (const time of state.counts.keys()) {
      if (time < current - windowMinutes - 1) state.counts.delete(time);
    }
    const counts = state.counts.get(current) ?? new Map<string, number>();
    counts.set(key, (counts.get(key) ?? 0) + 1);
    state.counts.set(current, counts);
  }

  recordAuthLimit(now: number) {
    this.increment(auth, now);
  }

  recordWebhook(platform: Platform, outcome: Outcome, now = Date.now()) {
    this.increment(`${platform}:${outcome}`, now);
  }

  async flushRequestSamples(db: Db, now: Date) {
    const state = this.state;
    if (!state) return;
    const end = bucket(now.getTime());
    const samples: (typeof events.$inferInsert)[] = [];
    for (let i = end - windowMinutes - 1; i < end; i++) {
      if (i < state.firstFullMinute) continue;
      const occurredAt = new Date(i * minute);
      const eventKey = `${state.id}:${i}`;
      const counts = state.counts.get(i);
      samples.push({
        metric: auth,
        eventKey,
        dimensionKey: "web",
        occurredAt,
        value: BigInt(counts?.get(auth) ?? 0),
      });
      // Coverage and nonzero counters share one insert. A missing minute is not zero.
      samples.push({
        metric: webhook,
        eventKey,
        dimensionKey: "web",
        occurredAt,
        value: 1n,
      });
      for (const [dimensionKey, value] of counts ?? []) {
        if (dimensionKey === auth) continue;
        samples.push({
          metric: webhook,
          eventKey: `${eventKey}:${dimensionKey}`,
          dimensionKey,
          occurredAt,
          value: BigInt(value),
        });
      }
    }
    await recordMetricEvents(db, samples);
  }

  private async totals(db: Db, now: Date, metric: string) {
    // Leave one full minute for all processes to flush their samples.
    const end = bucket(now.getTime()) - 1;
    const from = new Date((end - windowMinutes) * minute);
    const to = new Date(end * minute);
    const rows = await db
      .select({
        key: events.dimensionKey,
        minutes: sql<number>`count(distinct ${events.occurredAt})::int`,
        total: sql<string>`sum(${events.value})`,
      })
      .from(events)
      .where(
        and(
          eq(events.metric, metric),
          gte(events.occurredAt, from),
          lt(events.occurredAt, to),
        ),
      )
      .groupBy(events.dimensionKey);
    if (rows.find((row) => row.key === "web")?.minutes !== windowMinutes)
      return null;
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      values: new Map(rows.map((row) => [row.key, Number(row.total)])),
    };
  }

  async authLimitCount(db: Db, now: Date) {
    return (await this.totals(db, now, auth))?.values.get("web") ?? null;
  }

  async webhookProcessing(db: Db, now: Date) {
    const window = await this.totals(db, now, webhook);
    if (!window) return null;
    const { from, to, values } = window;
    const platforms = Object.fromEntries(
      platformSchema.options.map((platform) => {
        const counts = Object.fromEntries(
          webhookOutcomeSchema.options.map((outcome) => [
            outcome,
            values.get(`${platform}:${outcome}`) ?? 0,
          ]),
        );
        const attempts = counts.processed + counts.failed;
        return [
          platform,
          {
            counts,
            successRate: attempts ? counts.processed / attempts : null,
          },
        ];
      }),
    );
    return webhookProcessingSchema.parse({ from, to, platforms });
  }
}
