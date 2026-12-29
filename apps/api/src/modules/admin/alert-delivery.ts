import {
  type Db,
  adminAlertEvents as events,
  recordMailResult,
  adminAlertSubscriptions as subscriptions,
  systemSettings,
  users,
} from "@tikhub/db";
import {
  ApiFailure,
  adminAlertTypeSchema,
  ERROR_CODES,
  notificationStatusSchema,
  redisAlertSubjectSchema,
  userRoleSchema,
  userStatusSchema,
} from "@tikhub/shared";
import home from "@tikhub/shared/messages/zh.home.json" with { type: "json" };
import {
  createLogger,
  mailerFromSettings,
  renderEmail,
  smtpFailure,
} from "@tikhub/shared/server";
import { and, asc, eq, lte, sql } from "drizzle-orm";

const logger = createLogger({ service: "api-alerts" });
const status = notificationStatusSchema.enum;
const redisLabels = {
  "redis-core": "严重 · 会话与限流服务离线",
  "redis-cache": "降级 · 查询缓存离线",
  "redis-both": "严重 · Redis 双实例离线",
};
const labels = {
  webhook_signature_failed: "Webhook 验签失败（5 分钟）",
  auth_rate_limited: "认证限流（5 分钟）",
  worker_offline: "Worker 离线",
  redis_unavailable: "Redis 不可用",
  outbox_backlog: "任务投递延迟",
  queue_backlog: "队列积压",
  storage_unhealthy: "存储探测失败",
  cleanup_consecutive_failures: "清理连续失败",
};

export async function sendAlert(
  event: Pick<
    typeof events.$inferSelect,
    "alertType" | "subjectKey" | "observedValue" | "id"
  >,
  email: string,
  mailer: NonNullable<ReturnType<typeof mailerFromSettings>>,
  siteOrigin: () => Promise<string>,
) {
  const target = redisAlertSubjectSchema.safeParse(event.subjectKey);
  const label =
    event.alertType === adminAlertTypeSchema.enum.redis_unavailable &&
    target.success
      ? redisLabels[target.data]
      : labels[event.alertType];

  const origin = await siteOrigin().catch((err) => {
    logger.warn({ err, alertId: event.id }, "Alert link origin unavailable");
    return null;
  });
  const query = new URLSearchParams({
    tab: "logs",
    kind: "alert",
    q: event.id,
  });
  const link = origin ? new URL(`/admin?${query}`, origin).href : null;
  return mailer.send(
    email,
    renderEmail(
      {
        kind: "alert",
        label,
        target: event.subjectKey,
        value: event.observedValue,
        url: link,
        id: event.id,
      },
      home.title,
    ),
  );
}

const codes = {
  unknown: "SMTP_RESULT_UNKNOWN",
  unavailable: "SMTP_UNAVAILABLE",
  rejected: "SMTP_REJECTED",
};
const maxAttempts = 3;

async function claimAlert(db: Db, master: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        event: events,
        enabled: subscriptions.enabled,
        email: users.email,
        verified: users.emailVerified,
      })
      .from(events)
      .innerJoin(
        subscriptions,
        and(
          eq(subscriptions.adminUserId, events.adminUserId),
          eq(subscriptions.alertType, events.alertType),
        ),
      )
      .innerJoin(
        users,
        and(
          eq(users.id, events.adminUserId),
          eq(users.role, userRoleSchema.enum.admin),
          eq(users.status, userStatusSchema.enum.active),
        ),
      )
      .where(
        and(
          eq(events.deliveryStatus, status.pending),
          sql`${events.deliveryUpdatedAt} + make_interval(secs => ${events.attempts} * 60) <= now()`,
        ),
      )
      .orderBy(asc(events.triggeredAt), asc(events.id))
      .limit(1)
      .for("update", { of: events, skipLocked: true });
    if (!row) return null;
    const [smtp] = await tx
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, "smtp"));
    const id = eq(events.id, row.event.id);
    if (!row.enabled || row.event.resolvedAt || !row.verified) {
      await tx
        .update(events)
        .set({
          deliveryStatus: status.suppressed,
          deliveryUpdatedAt: new Date(),
          lastErrorCode: null,
        })
        .where(id);
      await recordMailResult(tx, row.event.id, "suppressed", "admin");
      return { kind: "suppressed" } as const;
    }
    let mailer: ReturnType<typeof mailerFromSettings>;
    try {
      mailer = mailerFromSettings(smtp, master);
    } catch (error) {
      if (
        error instanceof ApiFailure &&
        error.code === ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED
      ) {
        await tx.update(events).set({ lastErrorCode: error.code }).where(id);
        return { kind: "configuration_error", error } as const;
      }
      throw error;
    }
    if (!mailer) {
      await tx
        .update(events)
        .set({
          deliveryStatus: status.suppressed,
          deliveryUpdatedAt: new Date(),
          lastErrorCode: codes.unavailable,
        })
        .where(id);
      await recordMailResult(tx, row.event.id, "suppressed", "admin");
      return { kind: "suppressed" } as const;
    }
    const attempts = row.event.attempts + 1;
    await tx
      .update(events)
      .set({
        attempts,
        deliveryStatus: status.sending,
        deliveryUpdatedAt: new Date(),
      })
      .where(id);
    return { kind: "send", attempts, mailer, ...row } as const;
  });
}

export async function dispatchAdminAlerts(
  db: Db,
  master: string,
  siteOrigin: () => Promise<string>,
) {
  // A crashed sender may have handed the message to SMTP. Preserve uncertainty instead of resending.
  await db.transaction(async (tx) => {
    const stale = await tx
      .update(events)
      .set({
        deliveryStatus: status.unknown,
        deliveryUpdatedAt: new Date(),
        lastErrorCode: codes.unknown,
      })
      .where(
        and(
          eq(events.deliveryStatus, status.sending),
          lte(events.deliveryUpdatedAt, new Date(Date.now() - 120_000)),
        ),
      )
      .returning({ id: events.id, attempts: events.attempts });
    for (const row of stale)
      await recordMailResult(
        tx,
        `${row.id}:${row.attempts}`,
        "unknown",
        "admin",
      );
  });
  for (let index = 0; index < 5; index++) {
    const claimed = await claimAlert(db, master);
    if (!claimed) break;
    if (claimed.kind === "suppressed") continue;
    if (claimed.kind === "configuration_error") throw claimed.error;
    const { event, attempts, mailer, email } = claimed;
    const result = await sendAlert(event, email, mailer, siteOrigin).then(
      () => "accepted" as const,
      smtpFailure,
    );
    const retry = result === "retry" && attempts < maxAttempts;
    const outcome = result === "retry" ? "failed" : result;
    await db.transaction(async (tx) => {
      const now = new Date();
      const [updated] = await tx
        .update(events)
        .set({
          deliveryStatus: retry
            ? status.pending
            : outcome === "accepted"
              ? status.sent
              : status[outcome],
          deliveryUpdatedAt: now,
          sentAt: outcome === "accepted" ? now : null,
          lastErrorCode:
            outcome === "accepted"
              ? null
              : outcome === "unknown"
                ? codes.unknown
                : codes.rejected,
        })
        .where(
          and(
            eq(events.id, event.id),
            eq(events.deliveryStatus, status.sending),
            eq(events.attempts, attempts),
          ),
        )
        .returning({ id: events.id });
      if (updated)
        await recordMailResult(tx, `${event.id}:${attempts}`, outcome, "admin");
    });
  }
}
