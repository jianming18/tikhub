import { z } from "zod";

export const youtubeWebhookModeSchema = z.enum(["off", "observe", "recheck"]);
export const youtubeSubscriptionQuerySchema = z.object({
  "hub.mode": z.literal("subscribe"),
  "hub.topic": z.string().max(512),
  "hub.challenge": z.string().min(1).max(2048),
  "hub.lease_seconds": z
    .string()
    .regex(/^[1-9]\d{0,8}$/)
    .transform(Number),
});
export const youtubeAtomEntrySchema = z.object({
  channelId: z.string().regex(/^UC[A-Za-z0-9_-]{22}$/),
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  updated: z.iso.datetime({ offset: true }),
});
export const youtubeWebhookMetricsSchema = z.object({
  mode: youtubeWebhookModeSchema,
  pending: z.int().nonnegative(),
  expired: z.int().nonnegative(),
  waiting: z.int().nonnegative(),
  receiving: z.int().nonnegative(),
  unsubscribed: z.int().nonnegative(),
  lastReceivedAt: z.iso.datetime().nullable(),
});
