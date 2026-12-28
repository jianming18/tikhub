import { Injectable } from "@nestjs/common";
import {
  type Db,
  adminAlertEvents as events,
  adminAlertSubscriptions as subscriptions,
} from "@tikhub/db";
import {
  type AdminAlertType,
  ApiFailure,
  adminAlertTypeSchema,
  type alertInputSchema,
  alertThresholdKeys,
  DEFAULT_ALERT_COOLDOWN_SECONDS,
  defaultAlertThresholds,
  ERROR_CODES,
} from "@tikhub/shared";
import { eq } from "drizzle-orm";
import type { z } from "zod";
import { DatabaseService } from "../../common/database.service.js";
import { AdminAuditService } from "./admin-audit.service.js";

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

@Injectable()
export class AdminAlertsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AdminAuditService,
  ) {}

  async listAlertSubscriptions(
    adminId: string,
    db: Pick<Db, "select"> = this.database.getDb(),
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

  async saveAlertSubscription(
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
    return this.database.getDb().transaction(async (tx) => {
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
      await this.audit.write(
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
}
