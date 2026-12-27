import { z } from "zod";

export const workerConcurrencySchema = z.int().min(1).max(100);

export const paginationLimits = {
  firstPage: 1,
  minSize: 1,
  maxSize: 100,
  defaultSize: 20,
} as const;
