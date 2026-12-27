import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { adminAuditLogs, type Transaction, users } from "@tikhub/db";
import {
  announcementLevelSchema,
  auditActionSchema,
  ERROR_CODES,
  publishStatusSchema,
  r2SyncAuditSchema,
  type Tour,
  userRoleSchema,
  userStatusSchema,
} from "@tikhub/shared";
import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import { ApiFailure } from "../http";

type Action = z.infer<typeof auditActionSchema>;
const action = auditActionSchema.enum;
const tourFields = ["showVideo", "showScreens", "video", "screens"] as const;
const settingFields: Record<string, readonly string[]> = {
  public_tour: tourFields,
  site: ["domain"],
  public_contact: ["supportEmail", "operatorName", "privacy", "terms"],
  auth: ["registrationEnabled"],
  ai: ["enabled", "baseUrl", "model", "protocol"],
  smtp: ["enabled", "host", "port", "from", "username"],
  platform_tiktok: ["clientId"],
  platform_youtube: ["clientId"],
  storage_policy: ["retentionDays", "unpublishedRetentionDays"],
  scheduler: [
    "publishConcurrency",
    "syncConcurrency",
    "cleanupConcurrency",
    "activeWindowDays",
    "syncCooldownHours",
    "syncIntervalHours",
  ],
};
const tierFields = [
  "name",
  "maxAccounts",
  "maxDailyPublishes",
  "maxStorageBytes",
  "maxFileSizeBytes",
  "isDefault",
];
const nodeFields = [
  "name",
  "accountId",
  "bucket",
  "capacityLimitBytes",
  "status",
];

export function tourAuditChanges(previous: Tour, next: Tour) {
  const changes: Record<string, boolean> = {};
  for (const field of tourFields) {
    if (!isDeepStrictEqual(previous[field], next[field])) changes[field] = true;
  }
  return changes;
}

function keys(input: Record<string, unknown>, allowed: readonly string[]) {
  return allowed.filter(
    (key) => Object.hasOwn(input, key) && input[key] !== undefined,
  );
}

export function auditSummary(
  type: Action,
  target: string | null,
  input: Record<string, unknown>,
): (typeof adminAuditLogs.$inferInsert)["changeSummary"] {
  switch (type) {
    case action.update_account:
    case action.pause_account:
    case action.resume_account:
    case action.sync_account:
    case action.upload_media:
    case action.organize_media:
    case action.upload_cover:
    case action.create_publication:
    case action.edit_publication:
    case action.reschedule_publication:
    case action.cancel_publication:
    case action.retry_publication:
    case action.unlink_account:
      return { ownerId: String(input.ownerId) };
    case action.update_site_settings:
      if (
        target === "site" &&
        input.ipAccessClosed === true &&
        typeof input.domain === "string"
      )
        return {
          domain: input.domain,
          ipAccessClosed: true,
          changedFields: ["ipAccessClosed"],
        };
      if (target === "site_availability") {
        const allowed = [
          "announcement.enabled",
          "announcement.level",
          "announcement.message",
          "announcement.startsAt",
          "announcement.endsAt",
        ];
        return {
          changedFields: Array.isArray(input.changedFields)
            ? allowed.filter((field) =>
                (input.changedFields as unknown[]).includes(field),
              )
            : [],
          announcementEnabled: input.announcementEnabled === true,
          level: announcementLevelSchema.parse(input.level),
          version: typeof input.version === "number" ? input.version : 0,
        };
      }
      return {
        changedFields: keys(input, settingFields[target ?? ""] ?? []),
        credentialsUpdated: ["apiKey", "password", "clientSecret"].some(
          (key) => typeof input[key] === "string" && Boolean(input[key]),
        ),
      };
    case action.request_r2_sync:
      return r2SyncAuditSchema.parse(input);
    case action.create_storage_node:
    case action.update_storage_node:
      return {
        changedFields: keys(input, nodeFields),
        credentialsUpdated: Boolean(
          input.accessKeyId || input.secretAccessKey || input.analyticsToken,
        ),
      };
    case action.create_quota_tier:
    case action.update_quota_tier:
      return { changedFields: keys(input, tierFields) };
    case action.update_user:
      return {
        changedFields: keys(input, ["status", "tierId"]),
        status: userStatusSchema.safeParse(input.status).data ?? null,
      };
    case action.resolve_manual_review:
      return {
        resolution:
          publishStatusSchema.safeParse(input.resolution).data ?? null,
      };
    case action.update_alert_subscription:
      return {
        enabled: input.enabled === true,
        changedFields: keys(input, ["enabled", "threshold", "cooldownSeconds"]),
      };
    case action.retry_media_cleanup:
    case action.delete_media:
      return {
        cleanupQueued: true,
        ...(typeof input.ownerId === "string" && { ownerId: input.ownerId }),
      };
    default:
      return {};
  }
}

export async function writeAdminAudit(
  tx: Transaction,
  actorId: string | undefined,
  actionType: Action,
  targetType: string,
  targetId: string | null,
  input: Record<string, unknown> = {},
) {
  if (!actorId) return;
  const [actor] = await tx
    .select({ id: users.id })
    .from(users)
    .where(
      and(eq(users.id, actorId), eq(users.role, userRoleSchema.enum.admin)),
    )
    .for("key share");
  if (!actor)
    throw new ApiFailure(
      ERROR_CODES.FORBIDDEN,
      "Administrator access required",
    );
  await tx.insert(adminAuditLogs).values({
    id: randomUUID(),
    actorUserId: actor.id,
    actionType,
    targetType,
    targetId,
    changeSummary: auditSummary(actionType, targetId, input),
  });
}
