import { z } from "zod";
import { platformSchema } from "./enums.js";

export const overviewRangeSchema = z.enum(["7d", "30d"]);

export const overviewSchema = z.object({
  dashboard: z.object({
    services: z.record(
      platformSchema,
      z.object({
        configured: z.boolean(),
        active: z.int().nonnegative(),
      }),
    ),
  }),
});

export type OverviewData = z.infer<typeof overviewSchema>;
