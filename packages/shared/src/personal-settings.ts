import { z } from "zod";

export const notificationStatusSchema = z.enum([
  "pending",
  "sending",
  "sent",
  "failed",
  "suppressed",
  "unknown",
]);
