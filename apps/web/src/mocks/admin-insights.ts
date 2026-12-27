import {
  type AdminAlertType,
  type AdminLogItem,
  type AdminLogsQuery,
  adminAlertTypeSchema,
  adminLogsResultSchema,
  type alertInputSchema,
  type alertSubscriptionSchema,
  alertThresholdKeys,
  auditActionSchema,
  type auditResultSchema,
  auditTargetSchema,
  DEFAULT_ALERT_COOLDOWN_SECONDS,
  defaultAlertThresholds,
  ERROR_CODES,
  incidentCode,
  insightWindow,
  jobStatusSchema,
  mediaFileStatusSchema,
  notificationStatusSchema,
  shiftDay,
  userRoleSchema,
  userStatusSchema,
  utcDay,
} from "@tikhub/shared";
import type { z } from "zod";
import type { MockUser } from "./data";
import { jobs, mediaFiles, storageNodes } from "./data";
import { mockPage } from "./pagination";
import { failure, ok } from "./workspace";

type Query = {
  from?: string;
  to?: string;
  storageNodeId?: string;
};
type Subscription = z.output<typeof alertSubscriptionSchema>;
const mockState = globalThis as typeof globalThis & {
  alertSeedTime?: number;
  tikhubSubscriptionAudits?: z.infer<typeof auditResultSchema>["items"];
  tikhubAdminInsightSubscriptions?: Map<string, Subscription>;
};
mockState.tikhubAdminInsightSubscriptions ??= new Map();
mockState.tikhubSubscriptionAudits ??= [];
const edits = mockState.tikhubSubscriptionAudits;
const subscriptions = mockState.tikhubAdminInsightSubscriptions;

export function mockUserActivity(users: MockUser[], date: string) {
  return {
    registrations: users.filter((u) => u.createdAt.startsWith(date)).length,
    activeUsers: users.filter(
      (u) =>
        u.role === userRoleSchema.enum.user &&
        u.createdAt.slice(0, 10) <= date &&
        u.lastActiveAt &&
        date <= u.lastActiveAt.slice(0, 10),
    ).length,
  };
}
export function mockStorageMetrics(query: Query) {
  const window = insightWindow(query, 7, true);
  const nodes = storageNodes.filter(
    (n) => !query.storageNodeId || n.id === query.storageNodeId,
  );
  if (query.storageNodeId && !nodes.length)
    return failure(ERROR_CODES.NOT_FOUND, "Storage node not found");
  const ready = mediaFiles.filter(
    (file) =>
      file.status === mediaFileStatusSchema.enum.ready &&
      (!query.storageNodeId || file.storageNodeId === query.storageNodeId),
  );
  const daily = [];
  for (const node of nodes) {
    const files = ready.filter((file) => file.storageNodeId === node.id);
    for (let date = window.from; date < window.to; date = shiftDay(date, 1)) {
      const usedBytes = files.reduce(
        (sum, file) =>
          file.createdAt.slice(0, 10) <= date
            ? sum + file.sizeBytes + (file.thumbnailSizeBytes ?? 0)
            : sum,
        0,
      );
      daily.push({
        date,
        storageNodeId: node.id,
        usedBytes,
      });
    }
  }
  const today = ready.filter((file) => file.createdAt.startsWith(utcDay()));
  return ok({
    daily,
    uploadsToday: {
      videos: today.length,
      bytes: today.reduce((n, file) => n + file.sizeBytes, 0),
      partial: false,
    },
  });
}
export function mockDispatchThreshold(id: string) {
  const config = subscriptions.get(
    `${id}:${adminAlertTypeSchema.enum.outbox_backlog}`,
  );
  return config?.enabled ? (config.threshold?.seconds ?? null) : null;
}
export function mockSubscriptions(id: string) {
  return ok({
    items: adminAlertTypeSchema.options.map(
      (alertType) =>
        subscriptions.get(`${id}:${alertType}`) ?? {
          alertType,
          enabled: false,
          threshold: defaultAlertThresholds[alertType],
          cooldownSeconds: DEFAULT_ALERT_COOLDOWN_SECONDS,
          updatedAt: null,
        },
    ),
  });
}

export function recordMockSync(
  actorUserId: string,
  targetId: string,
  taskId: string,
  reused: boolean,
) {
  edits.unshift({
    id: crypto.randomUUID(),
    actorUserId,
    targetId,
    createdAt: new Date().toISOString(),
    actionType: auditActionSchema.enum.request_r2_sync,
    targetType: auditTargetSchema.enum.storage_node,
    changeSummary: { taskId, reused },
  });
}

export function mockSaveSubscription(
  id: string,
  alertType: AdminAlertType,
  input: z.output<typeof alertInputSchema>,
) {
  if (
    Object.keys(input.threshold).length !== 1 ||
    input.threshold[alertThresholdKeys[alertType]] === undefined
  )
    return failure(ERROR_CODES.VALIDATION_ERROR, "Invalid alert threshold");
  const saved = { alertType, ...input, updatedAt: new Date().toISOString() };
  subscriptions.set(`${id}:${alertType}`, saved);
  edits.unshift({
    id: crypto.randomUUID(),
    actorUserId: id,
    actionType: auditActionSchema.enum.update_alert_subscription,
    targetType: auditTargetSchema.enum.alert_subscription,
    targetId: alertType,
    createdAt: saved.updatedAt,
    changeSummary: {
      enabled: input.enabled,
      changedFields: ["enabled", "threshold", "cooldownSeconds"],
    },
  });
  return ok(saved);
}
mockState.alertSeedTime ??= Date.now();
const seedTime = mockState.alertSeedTime;
const ago = (minutes: number) =>
  new Date(seedTime - minutes * 60000).toISOString();
function auditRows(id: string) {
  const actions = auditActionSchema.enum;
  const targets = auditTargetSchema.enum;
  const changes = [
    {
      targetId: "scheduler",
      changedFields: [
        "syncIntervalHours",
        "activeWindowDays",
        "syncCooldownHours",
      ],
    },
    { targetId: "platform_youtube", changedFields: ["clientId"] },
    { targetId: "storage_policy", changedFields: ["retentionDays"] },
    { targetId: "auth", changedFields: ["registrationEnabled"] },
    { targetId: "public_contact", changedFields: ["supportEmail"] },
  ];
  const seed: z.infer<typeof auditResultSchema>["items"] = [
    {
      id: "mock-audit-ai",
      actorUserId: id,
      createdAt: ago(2),
      actionType: actions.update_site_settings,
      targetType: targets.setting,
      targetId: "ai",
      changeSummary: {
        changedFields: ["enabled", "model"],
        credentialsUpdated: true,
      },
    },
    {
      id: "mock-audit-user",
      actorUserId: id,
      createdAt: ago(9),
      actionType: actions.update_user,
      targetType: targets.user,
      targetId: "user-jamie",
      changeSummary: {
        changedFields: ["status"],
        status: userStatusSchema.enum.disabled,
      },
    },
    {
      id: "mock-audit-storage",
      actorUserId: id,
      createdAt: ago(21),
      actionType: actions.update_storage_node,
      targetType: targets.storage_node,
      targetId: "node-primary",
      changeSummary: {
        changedFields: ["name", "priority", "capacityLimitBytes", "region"],
      },
    },
    {
      id: "mock-audit-tier",
      actorUserId: id,
      createdAt: ago(44),
      actionType: actions.update_quota_tier,
      targetType: targets.quota_tier,
      targetId: "tier-default",
      changeSummary: { changedFields: ["maxAccounts", "maxDailyPublishes"] },
    },
    ...Array.from({ length: 18 }, (_, i) => {
      const { targetId, changedFields } = changes[i % changes.length];
      return {
        targetId,
        changeSummary: { changedFields },
        id: `mock-schedule-${i}`,
        actorUserId: id,
        createdAt: ago(69 + i * 64),
        actionType: actions.update_site_settings,
        targetType: targets.setting,
      };
    }),
  ];
  return [...edits.filter((r) => r.actorUserId === id), ...seed];
}

const types = adminAlertTypeSchema.enum;
const delivery = notificationStatusSchema.enum;
const alerts: Extract<AdminLogItem, { kind: "alert" }>["summary"][] = [
  {
    id: "mock-worker-alert",
    alertType: types.worker_offline,
    subjectKey: "worker",
    observedValue: 260,
    threshold: { seconds: 180 },
    triggeredAt: ago(3),
    resolvedAt: null,
    deliveryStatus: delivery.suppressed,
    sentAt: null,
    lastErrorCode: "SMTP_UNAVAILABLE",
  },
  {
    id: "mock-storage-alert",
    alertType: types.storage_unhealthy,
    subjectKey: "node-primary",
    observedValue: 4,
    threshold: { consecutiveFailures: 3 },
    triggeredAt: ago(16),
    resolvedAt: null,
    deliveryStatus: delivery.sent,
    sentAt: ago(15),
    lastErrorCode: null,
  },
  {
    id: "mock-queue-alert",
    alertType: types.queue_backlog,
    subjectKey: "queue",
    observedValue: 24,
    threshold: { readyJobs: 20 },
    triggeredAt: ago(35),
    resolvedAt: ago(9),
    deliveryStatus: delivery.sent,
    sentAt: ago(34),
    lastErrorCode: null,
  },
  {
    id: "mock-cleanup-alert",
    alertType: types.cleanup_consecutive_failures,
    subjectKey: "media-jamie-test",
    observedValue: 3,
    threshold: { consecutiveFailures: 3 },
    triggeredAt: ago(87),
    resolvedAt: ago(47),
    deliveryStatus: delivery.failed,
    sentAt: null,
    lastErrorCode: "SMTP_REJECTED",
  },
  ...[148, 152, 247, 261, 288, 392, 609, 717, 898, 1051, 1100, 1106].map(
    (n, i) => ({
      id: `mock-backlog-${i}`,
      alertType: types.queue_backlog,
      subjectKey: "queue",
      observedValue: 25 + i,
      threshold: { readyJobs: 20 },
      triggeredAt: ago(n),
      resolvedAt: ago(n - 2),
      deliveryStatus: delivery.sent,
      sentAt: ago(n - 1),
      lastErrorCode: null,
    }),
  ),
];

import { previewWebErrors } from "@/server/web-errors";
export function mockAdminLogs(id: string, query: AdminLogsQuery) {
  const audits = auditRows(id);
  const source: AdminLogItem[] = [
    ...previewWebErrors(),
    ...jobs
      .filter((job) => job.status === jobStatusSchema.enum.failed)
      .map((job) => ({
        kind: "job" as const,
        level: "error" as const,
        id: job.id,
        target: job.id,
        label: job.type,
        timestamp: job.createdAt,
        summary: {
          ...job,
          status: jobStatusSchema.enum.failed,
          lastError: incidentCode(job.lastError),
        },
      })),
    {
      kind: "platform",
      id: "mock-limit",
      level: "warn",
      platform: "tiktok",
      endpoint: "video_list",
      label: "rate_limited",
      target: "mock-tiktok",
      timestamp: ago(2),
      summary: "平台接口触发限流，请稍后重试。",
    },
    {
      kind: "platform",
      id: "mock-auth",
      level: "error",
      platform: "youtube",
      endpoint: "oauth_token",
      label: "auth_error",
      target: "oauth_token",
      timestamp: ago(5),
      summary: "令牌请求失败，请检查授权配置和平台连接。",
    },
    ...alerts.map((summary) => ({
      kind: "alert" as const,
      level: summary.resolvedAt ? ("warn" as const) : ("error" as const),
      id: summary.id,
      label: summary.alertType,
      target: summary.subjectKey,
      status: summary.resolvedAt
        ? ("resolved" as const)
        : ("unresolved" as const),
      timestamp: summary.triggeredAt,
      summary,
    })),
    ...audits.map((summary) => ({
      kind: "audit" as const,
      level: "info" as const,
      id: summary.id,
      label: summary.actionType,
      target: summary.targetId,
      timestamp: summary.createdAt,
      summary,
    })),
  ];
  const q = query.q?.toLowerCase();
  const rows = source.filter((row) => {
    if (query.kind !== "all" && query.kind !== row.kind) return false;
    const day = utcDay(new Date(row.timestamp));
    if ((query.from && day < query.from) || (query.to && day >= query.to))
      return false;
    return (
      !q ||
      [
        row.id,
        row.target,
        row.label,
        ...(row.kind === "platform" ? [row.endpoint, row.platform] : []),
        row.kind === "job" ? row.summary.lastError : null,
      ].some((value) => value?.toLowerCase().includes(q))
    );
  });
  const counts = { all: rows.length, info: 0, warn: 0, error: 0 };
  for (const row of rows) counts[row.level]++;
  const items = rows
    .filter((row) => query.level === "all" || query.level === row.level)
    .sort(
      (a, b) =>
        b.timestamp.localeCompare(a.timestamp) ||
        b.id.localeCompare(a.id) ||
        b.kind.localeCompare(a.kind),
    );
  return ok(adminLogsResultSchema.parse({ counts, ...mockPage(items, query) }));
}
