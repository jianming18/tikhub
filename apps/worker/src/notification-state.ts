import {
  type Db,
  userNotificationDeliveries as deliveries,
  jobState,
  type jobs,
  type Transaction,
} from "@tikhub/db";
import { notificationStatusSchema, WORKER_FAILURE_CODES } from "@tikhub/shared";
import { createLogger } from "@tikhub/shared/server";
import { and, eq } from "drizzle-orm";
import { settle, withLease } from "./queue.js";

type Job = typeof jobs.$inferSelect;
const status = notificationStatusSchema.enum;
const logger = createLogger({ service: "worker-notifications" });

const notificationOwner = (job: Job) =>
  and(
    eq(deliveries.id, String(job.payload.deliveryId ?? "")),
    eq(deliveries.userId, String(job.payload.userId ?? "")),
  );

export async function markNotificationUnknown(tx: Transaction, job: Job) {
  const code = WORKER_FAILURE_CODES.SMTP_RESULT_UNKNOWN;
  const [row] = await tx
    .update(deliveries)
    .set({ status: status.unknown, lastErrorCode: code, updatedAt: new Date() })
    .where(and(notificationOwner(job), eq(deliveries.status, status.sending)))
    .returning({ id: deliveries.id });
  if (!row) return null;
  logger.warn({ code }, "SMTP delivery outcome is unknown");
  return code;
}

export function failPendingNotification(
  tx: Transaction,
  job: Job,
  code: string,
) {
  return tx
    .update(deliveries)
    .set({ status: status.failed, lastErrorCode: code, updatedAt: new Date() })
    .where(and(notificationOwner(job), eq(deliveries.status, status.pending)));
}

// Drain jobs queued before subscription mail was retired without contacting SMTP.
export async function suppressLegacyNotification(db: Db, job: Job) {
  await withLease(db, job, async (tx) => {
    const code = await markNotificationUnknown(tx, job);
    if (!code) {
      await tx
        .update(deliveries)
        .set({ status: status.suppressed, updatedAt: new Date() })
        .where(
          and(notificationOwner(job), eq(deliveries.status, status.pending)),
        );
    }
    await settle(tx, job, code ? jobState.failed : jobState.cancelled, code);
  });
}
