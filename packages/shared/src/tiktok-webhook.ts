import { z } from "zod";

export const tiktokWebhookModeSchema = z.enum(["observe", "recheck"]);

export const tiktokPublishEventSchema = z.enum([
  "post.publish.complete",
  "post.publish.failed",
  "post.publish.publicly_available",
]);

const identifier = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[!-~]+$/);
export const tiktokWebhookSchema = z.object({
  client_key: identifier,
  event: identifier,
});
export const tiktokPublishWebhookSchema = tiktokWebhookSchema.extend({
  event: tiktokPublishEventSchema,
  user_openid: identifier,
  create_time: z.int().positive().max(253402300799),
  content: z.string(),
});
export const tiktokPublishContentSchema = z.object({ publish_id: identifier });
