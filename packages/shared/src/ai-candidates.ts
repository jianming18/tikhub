import { z } from "zod";
import { apiErrorSchema } from "./api.js";
import { platformSchema } from "./enums.js";
import { targetLanguageSchema } from "./governance.js";
import {
  publishBatchSelectionSchema,
  publishTargetSchema,
  tiktokCopySchema,
  youtubeCopySchema,
} from "./publish-targets.js";

export const aiDraftCandidateLimit = 20;
export const aiCandidateCountLimit = 5;

export const aiLengthSchema = z.enum(["short", "medium", "long"]);
export const aiStyleSchema = z.strictObject({
  tone: z.string().trim().min(1).max(200).optional(),
  length: aiLengthSchema.optional(),
  brandDescription: z.string().trim().min(1).max(2000).optional(),
});

export const aiCandidateActionSchema = z.enum([
  "title_candidates",
  "tag_candidates",
  "rewrite",
  "shorten",
  "translate",
]);
const hasContent = (
  copy: Record<string, string | string[] | null | undefined>,
) => Object.values(copy).some((value) => Boolean(value?.length));
export const aiCandidateSourceSchema = z
  .strictObject({
    ...tiktokCopySchema.shape,
    ...youtubeCopySchema.shape,
  })
  .refine(hasContent);
export const aiCandidateOptionsSchema = z
  .strictObject({
    action: aiCandidateActionSchema,
    targetLanguage: targetLanguageSchema.optional(),
    candidateCount: z.int().min(1).max(aiCandidateCountLimit).default(3),
    style: aiStyleSchema.optional(),
  })
  .refine(
    ({ action, targetLanguage }) =>
      action !== aiCandidateActionSchema.enum.translate || !!targetLanguage,
    { path: ["targetLanguage"] },
  );
export const aiCandidatesInputSchema = aiCandidateOptionsSchema.extend({
  source: aiCandidateSourceSchema,
  platforms: z
    .array(platformSchema)
    .min(1)
    .max(2)
    .refine((platforms) => new Set(platforms).size === platforms.length),
});
export const aiDraftCandidatesInputSchema = aiCandidateOptionsSchema.extend({
  batchId: publishTargetSchema.shape.id,
  targets: publishBatchSelectionSchema.shape.targets.max(aiDraftCandidateLimit),
});

const generatedContent = (
  copy: Record<string, string | string[] | null | undefined>,
) =>
  hasContent(copy) &&
  Object.values(copy).every((value) => value !== null && value !== "");
const distinct = (candidates: { copy: object }[]) =>
  new Set(candidates.map(({ copy }) => JSON.stringify(copy))).size ===
  candidates.length;

const { tiktok, youtube } = platformSchema.enum;
const aiOutputSchema = z.discriminatedUnion("platform", [
  z.strictObject({
    platform: z.literal(tiktok),
    candidates: z
      .array(
        z.strictObject({ copy: tiktokCopySchema.refine(generatedContent) }),
      )
      .min(1)
      .max(aiCandidateCountLimit)
      .refine(distinct),
  }),
  z.strictObject({
    platform: z.literal(youtube),
    candidates: z
      .array(
        z.strictObject({ copy: youtubeCopySchema.refine(generatedContent) }),
      )
      .min(1)
      .max(aiCandidateCountLimit)
      .refine(distinct),
  }),
]);
export const aiCandidatesSchema = z.strictObject({
  outputs: z.array(aiOutputSchema).min(1).max(2),
});
export const aiDraftCandidatesSchema = z.object({
  results: z.array(
    z.union([
      z.object({
        ...publishBatchSelectionSchema.shape.targets.element.shape,
        outputs: aiCandidatesSchema.shape.outputs,
      }),
      z.object({
        id: publishTargetSchema.shape.id,
        error: apiErrorSchema.shape.error,
      }),
    ]),
  ),
});
export type AiCandidatesInput = z.infer<typeof aiCandidatesInputSchema>;
export type AiDraftCandidatesInput = z.infer<
  typeof aiDraftCandidatesInputSchema
>;
export type AiDraftCandidates = z.infer<typeof aiDraftCandidatesSchema>;
export type AiOutput = z.infer<typeof aiOutputSchema>;
