import {
  jobStatusSchema,
  jobTypeSchema,
  workerHeartbeatStatusSchema,
} from "@tikhub/shared";
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { auditTimestamps, enumValues, instant } from "./columns.js";

export const jobs = pgTable(
  "task_outbox",
  {
    id: text("id").primaryKey(),
    type: text("type")
      .$type<(typeof jobTypeSchema.options)[number]>()
      .notNull(),
    status: text("status")
      .$type<(typeof jobStatusSchema.options)[number]>()
      .default(jobStatusSchema.enum.queued)
      .notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    dedupeKey: text("dedupe_key"),
    runAt: instant("run_at").defaultNow().notNull(),
    deliveryId: uuid("delivery_id").notNull().defaultRandom(),
    dispatchAfter: instant("dispatch_after").defaultNow().notNull(),
    dispatchedAt: instant("dispatched_at"),
    dispatchAttempts: integer("dispatch_attempts").default(0).notNull(),
    dispatchOwner: text("dispatch_owner"),
    lockedAt: instant("locked_at"),
    lockedUntil: instant("locked_until"),
    lockedBy: text("locked_by"),
    attempts: integer("attempts").default(0).notNull(),
    maxAttempts: integer("max_attempts").default(3).notNull(),
    lastError: text("last_error"),
    ...auditTimestamps(),
  },
  (table) => [
    check("jobs_type_check", enumValues(table.type, jobTypeSchema.options)),
    check(
      "jobs_status_check",
      enumValues(table.status, jobStatusSchema.options),
    ),
    index("jobs_dispatch_idx")
      .on(table.dispatchAfter, table.id)
      .where(
        sql`${table.status} = ${jobStatusSchema.enum.queued}`.inlineParams(),
      ),
    index("jobs_poll_idx")
      .on(table.type, table.runAt)
      .where(
        sql`${table.status} = ${jobStatusSchema.enum.queued}`.inlineParams(),
      ),
    index("jobs_lease_idx")
      .on(table.lockedUntil)
      .where(
        sql`${table.status} = ${jobStatusSchema.enum.running}`.inlineParams(),
      ),
    index("jobs_dedupe_history_idx").on(
      table.dedupeKey,
      table.createdAt.desc(),
    ),
    // A retry can reuse the key once the previous job reaches a terminal state.
    uniqueIndex("jobs_active_dedupe_idx")
      .on(table.dedupeKey)
      .where(
        sql`${enumValues(table.status, [jobStatusSchema.enum.queued, jobStatusSchema.enum.running])} and ${table.dedupeKey} is not null`,
      ),
  ],
);

export const workerHeartbeats = pgTable(
  "worker_heartbeats",
  {
    workerId: text("worker_id").primaryKey(),
    status: text("status")
      .$type<(typeof workerHeartbeatStatusSchema.options)[number]>()
      .default(workerHeartbeatStatusSchema.enum.running)
      .notNull(),
    startedAt: instant("started_at").notNull(),
    lastHeartbeatAt: instant("last_heartbeat_at").notNull(),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
  },
  (table) => [
    check(
      "worker_heartbeats_status_check",
      enumValues(table.status, workerHeartbeatStatusSchema.options),
    ),
  ],
);

export const taskExecutions = pgTable(
  "task_executions",
  {
    jobId: text("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    deliveryId: uuid("delivery_id").notNull(),
    workerId: text("worker_id").notNull(),
    attempt: integer("attempt").notNull(),
    startedAt: instant("started_at").defaultNow().notNull(),
    endedAt: instant("ended_at"),
    result: text("result").$type<(typeof jobStatusSchema.options)[number]>(),
    error: text("error"),
  },
  (t) => [
    primaryKey({ columns: [t.jobId, t.deliveryId] }),
    uniqueIndex("task_executions_active_idx")
      .on(t.jobId)
      .where(sql`${t.endedAt} is null`),
  ],
);

// A deletion can remove both user and channel. Only the outbox entry owns this short-lived credential.
export const youtubeRevocations = pgTable(
  "youtube_revocations",
  {
    jobId: text("job_id")
      .primaryKey()
      .references(() => jobs.id, { onDelete: "cascade" }),
    channelKey: text("channel_key").notNull(),
    tokenEncrypted: text("token_encrypted").notNull(),
    leasedUntil: instant("leased_until"),
    expiresAt: instant("expires_at")
      .notNull()
      .default(sql`now() + interval '6 days'`),
  },
  (t) => [
    index("youtube_revocations_channel_idx").on(t.channelKey),
    index("youtube_revocations_expiry_idx").on(t.expiresAt),
  ],
);
