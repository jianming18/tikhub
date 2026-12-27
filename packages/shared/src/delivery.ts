import { z } from "zod";
export const deliverySchema = z
  .object({ id: z.string().min(1), deliveryId: z.uuid() })
  .strict();
export type Delivery = z.infer<typeof deliverySchema>;
