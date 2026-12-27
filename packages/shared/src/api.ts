import { z } from "zod";
import { errorCodeSchema } from "./errors.js";
import { paginationLimits } from "./limits.js";

export type ApiSuccess<T> = { ok: true; data: T };
export type ApiError = z.infer<typeof apiErrorSchema>;
export type ApiResponse<T> = ApiSuccess<T> | ApiError;
export type PaginationMeta = z.infer<typeof paginationMetaSchema>;
export type PaginatedData<T> = { items: T[]; pagination: PaginationMeta };

export const apiErrorSchema = z.strictObject({
  ok: z.literal(false),
  error: z.strictObject({
    code: errorCodeSchema,
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});

export function apiSuccessSchema<T extends z.ZodType>(data: T) {
  return z.strictObject({ ok: z.literal(true), data });
}

export function apiResponseSchema<T extends z.ZodType>(data: T) {
  return z.discriminatedUnion("ok", [apiSuccessSchema(data), apiErrorSchema]);
}

const pageSchema = z.int().positive();
const pageSizeSchema = z
  .int()
  .min(paginationLimits.minSize)
  .max(paginationLimits.maxSize);
const queryInteger = z.union([
  z.number(),
  z
    .string()
    .regex(/^[0-9]+$/)
    .transform(Number),
]);

export const paginationQuerySchema = z.object({
  page: queryInteger.pipe(pageSchema).default(paginationLimits.firstPage),
  pageSize: queryInteger
    .pipe(pageSizeSchema)
    .default(paginationLimits.defaultSize),
});

export const paginationMetaSchema = z
  .object({
    page: pageSchema,
    pageSize: pageSizeSchema,
    total: z.int().nonnegative(),
    totalPages: z.int().nonnegative(),
  })
  .refine(
    ({ pageSize, total, totalPages }) =>
      totalPages === Math.ceil(total / pageSize),
    {
      path: ["totalPages"],
      message: "Total pages must match the total and page size",
    },
  );

export function paginatedDataSchema<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item), pagination: paginationMetaSchema });
}
