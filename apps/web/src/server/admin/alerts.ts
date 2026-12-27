import {
  type adminAlertEvents as events,
  adminAlertSubscriptions as subscriptions,
} from "@tikhub/db";
import {
  type AdminAlertType,
  adminAlertTypeSchema,
  type alertInputSchema,
  alertThresholdKeys,
  DEFAULT_ALERT_COOLDOWN_SECONDS,
  defaultAlertThresholds,
  ERROR_CODES,
} from "@tikhub/shared";
import { eq } from "drizzle-orm";
import type { z } from "zod";
import { webDb } from "../database";
import { ApiFailure } from "../http";
import { writeAdminAudit } from "./audit";

function subscriptionView(
  alertType: AdminAlertType,
  row?: typeof subscriptions.$inferSelect,
) {
  return {
    alertType,
    enabled: row?.enabled ?? false,
    threshold: row?.threshold ?? defaultAlertThresholds[alertType],
    cooldownSeconds: row?.cooldownSeconds ?? DEFAULT_ALERT_COOLDOWN_SECONDS,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}

export async function listAlertSubscriptions(
  adminId: string,
  db: Pick<ReturnType<typeof webDb>, "select"> = webDb(),
) {
  const rows = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.adminUserId, adminId));
  return {
    items: adminAlertTypeSchema.options.map((type) =>
      subscriptionView(
        type,
        rows.find(({ alertType }) => alertType === type),
      ),
    ),
  };
}

export async function saveAlertSubscription(
  adminId: string,
  alertType: AdminAlertType,
  input: z.output<typeof alertInputSchema>,
) {
  const key = alertThresholdKeys[alertType];
  if (
    Object.keys(input.threshold).length !== 1 ||
    input.threshold[key] === undefined
  )
    throw new ApiFailure(
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid alert threshold",
    );
  return webDb().transaction(async (tx) => {
    const values = {
      adminUserId: adminId,
      alertType,
      ...input,
      updatedAt: new Date(),
    };
    const [row] = await tx
      .insert(subscriptions)
      .values(values)
      .onConflictDoUpdate({
        target: [subscriptions.adminUserId, subscriptions.alertType],
        set: { ...input, updatedAt: values.updatedAt },
      })
      .returning();
    await writeAdminAudit(
      tx,
      adminId,
      "update_alert_subscription",
      "alert_subscription",
      alertType,
      input,
    );
    return subscriptionView(alertType, row);
  });
}

export function alertView(row: typeof events.$inferSelect) {
  return {
    id: row.id,
    alertType: row.alertType,
    subjectKey: row.subjectKey,
    observedValue: Number(row.observedValue),
    threshold: row.thresholdSnapshot,
    triggeredAt: row.triggeredAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    deliveryStatus: row.deliveryStatus,
    sentAt: row.sentAt?.toISOString() ?? null,
    lastErrorCode: row.lastErrorCode,
  };
}
