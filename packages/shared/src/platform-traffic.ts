import { z } from "zod";

export const platformEndpointSchema = z.enum([
  "oauth_token",
  "oauth_callback",
  "identity",
  "creator_info",
  "video_list",
  "video_query",
  "analytics",
  "publish_init",
  "publish_status",
  "thumbnail",
  "video_chunk",
]);
export const platformOutcomeSchema = z.enum([
  "success",
  "limited",
  "rejected",
  "auth_error",
  "upstream",
  "network",
]);
export type PlatformSample = {
  id: string;
  endpoint: z.infer<typeof platformEndpointSchema>;
  outcome: z.infer<typeof platformOutcomeSchema>;
  occurredAt: Date;
  elapsedMs: number;
};
const count = z.int().nonnegative();
export const platformTrafficSchema = z.object({
  requests: count.nullable(),
  averageMs: count.nullable(),
  limited: count.nullable(),
  chunks: count.nullable(),
  lastSuccessAt: z.iso.datetime().nullable(),
});
