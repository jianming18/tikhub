import { z } from "zod";

export const userRoleSchema = z.enum(["user", "admin"]);
export const userStatusSchema = z.enum(["active", "disabled"]);
export const platformSchema = z.enum(["tiktok", "youtube"]);
export const socialAccountStatusSchema = z.enum([
  "active",
  "reauth_required",
  "disconnected",
]);
export const storageNodeStatusSchema = z.enum([
  "active",
  "readonly",
  "disabled",
]);
export const mediaFileStatusSchema = z.enum([
  "pending_upload",
  "ready",
  "deleting",
  "delete_failed",
  "deleted",
]);
export const publishStatusSchema = z.enum([
  "draft",
  "queued",
  "running",
  "platform_accepted",
  "published",
  "manual_review",
  "failed",
  "cancelled",
]);
const publishStatus = publishStatusSchema.enum;
export const billablePublishStatuses = [
  publishStatus.queued,
  publishStatus.running,
  publishStatus.platform_accepted,
  publishStatus.published,
  publishStatus.manual_review,
];
export const jobTypeSchema = z.enum([
  "publish_video",
  "poll_publish_status",
  "set_youtube_cover",
  "sync_account",
  "refresh_hourly_views",
  "cleanup_object",
  "revoke_youtube",
  "r2_usage_sync",
  "send_notification",
  "inspect_media",
]);
export const jobStatusSchema = z.enum([
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
]);
export const workerHeartbeatStatusSchema = z.enum(["running", "stopped"]);
export const aiProtocolSchema = z.enum(["chat_completions", "responses"]);

export type UserRole = z.infer<typeof userRoleSchema>;
export type Platform = z.infer<typeof platformSchema>;
export type MediaFileStatus = z.infer<typeof mediaFileStatusSchema>;
export type PublishStatus = z.infer<typeof publishStatusSchema>;
export type JobType = z.infer<typeof jobTypeSchema>;
