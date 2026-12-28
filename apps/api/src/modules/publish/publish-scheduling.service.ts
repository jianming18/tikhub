import { Injectable } from "@nestjs/common";
import {
  jobState,
  jobs,
  lockActiveJobs,
  nextDelivery,
  publishKey,
  publishUsage,
  readTarget,
  type Transaction,
  userTier,
} from "@tikhub/db";
import {
  ApiFailure,
  ERROR_CODES,
  minimumScheduleLeadMs,
  type PublishCalendarReschedule,
  publishStatusSchema,
  utcDay,
} from "@tikhub/shared";
import {
  hasScheduleOverlap,
  parsePublishSchedule,
} from "@tikhub/shared/server";
import { desc, eq } from "drizzle-orm";
import { missingTarget, quotaBlock } from "./publish-target-validation.js";

const state = publishStatusSchema.enum;
type Job = typeof jobs.$inferSelect;
type RecordState = {
  status: (typeof publishStatusSchema.options)[number];
  scheduledAt: string | null;
  version: number;
};
type JobState = Pick<Job, "status" | "attempts"> & {
  lockedAt: Date | string | null;
  lockedUntil: Date | string | null;
  lockedBy: string | null;
};

function hasClaim(job: JobState | undefined) {
  return (
    !!job &&
    (job.status === jobState.running ||
      job.attempts > 0 ||
      job.lockedAt !== null ||
      job.lockedUntil !== null ||
      job.lockedBy !== null)
  );
}

@Injectable()
export class PublishSchedulingService {
  canReschedulePublication(status: RecordState["status"], job?: JobState) {
    return (
      status === state.queued &&
      job?.status === jobState.queued &&
      !hasClaim(job)
    );
  }

  assertCalendarVersion(
    record: RecordState,
    job: JobState | undefined,
    expectedVersion: number,
  ): asserts job is JobState {
    if (
      this.canReschedulePublication(record.status, job) &&
      record.version === expectedVersion
    )
      return;
    const claimed =
      hasClaim(job) &&
      (record.status === state.queued ||
        record.status === state.running ||
        job?.status === jobState.running);
    throw new ApiFailure(
      claimed
        ? ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS
        : ERROR_CODES.PUBLISH_TARGET_CONFLICT,
      claimed
        ? "Publication has been claimed by a worker"
        : "Publication target changed",
      { ...record, jobStatus: job?.status ?? null },
    );
  }

  async lockOwnedPublication(tx: Transaction, owner: string, id: string) {
    const [owned] = await readTarget(tx, owner, id);
    if (!owned) throw missingTarget();

    // Lock the active job before the record so a concurrent worker either claims it first or sees the new time.
    const key = publishKey(id);
    const [active] = await lockActiveJobs(tx, [key]);
    const [record] = await readTarget(tx, owner, id, true);
    if (!record) throw missingTarget();
    const recent =
      active ??
      (
        await tx
          .select()
          .from(jobs)
          .where(eq(jobs.dedupeKey, key))
          .orderBy(desc(jobs.createdAt), desc(jobs.id))
          .limit(1)
      )[0];
    return { record, job: recent };
  }

  assertScheduleLead(scheduledAt: Date, now: Date) {
    if (scheduledAt.getTime() < now.getTime() + minimumScheduleLeadMs)
      throw new ApiFailure(
        ERROR_CODES.INVALID_SCHEDULE_TIME,
        "Publication time cannot be in the past",
      );
  }

  parseCalendarReschedule(input: PublishCalendarReschedule, now: Date) {
    const scheduledAt = parsePublishSchedule(
      input.scheduledAt,
      input.scheduleTimeZone,
    );
    if (!scheduledAt)
      throw new ApiFailure(
        ERROR_CODES.INVALID_SCHEDULE_TIME,
        "Schedule does not match the time zone",
      );
    if (hasScheduleOverlap(scheduledAt, input.scheduleTimeZone))
      throw new ApiFailure(
        ERROR_CODES.SCHEDULE_DST_OVERLAP,
        "Choose a time outside the repeated daylight saving hour",
      );
    this.assertScheduleLead(scheduledAt, now);
    return scheduledAt;
  }

  async checkScheduleQuota(
    tx: Transaction,
    owner: string,
    tierId: string | null,
    before: string | null,
    after: Date,
  ) {
    const day = utcDay(after);
    if (tierId !== null && day !== before) {
      const tier = await userTier(tx, tierId);
      const used = await publishUsage(tx, owner, day);
      if (used >= tier.maxDailyPublishes)
        throw new ApiFailure(
          ERROR_CODES.DAILY_PUBLISH_LIMIT_EXCEEDED,
          "Daily publishing limit exceeded",
          quotaBlock(day, { used, limit: tier.maxDailyPublishes }).details,
        );
    }
    return day;
  }

  updateJobSchedule(
    tx: Transaction,
    jobId: string,
    scheduledAt: Date,
    now: Date,
  ) {
    return tx
      .update(jobs)
      .set({ ...nextDelivery(), runAt: scheduledAt, updatedAt: now })
      .where(eq(jobs.id, jobId));
  }
}
