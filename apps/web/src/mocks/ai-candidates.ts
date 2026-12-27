import {
  type AiCandidatesInput,
  type AiDraftCandidatesInput,
  type AiOutput,
  aiCandidateActionSchema,
  ERROR_CODES,
  platformSchema,
} from "@tikhub/shared";
import { generateDraftCandidates } from "@/server/ai-candidates";
import { ApiFailure } from "@/server/http";
import { aiServiceEnabled } from "./admin-settings";
import { checkMockBudget } from "./ai-budget";
import { getMockAuth } from "./auth";
import { readMockBatchDraft, requireMockBatch } from "./publish-targets";
import { failure, ok } from "./workspace";

function generate({
  action,
  source,
  platforms,
  targetLanguage,
  candidateCount,
}: AiCandidatesInput) {
  const outputs = platforms.map((platform): AiOutput => {
    const chinese = targetLanguage
      ? targetLanguage.startsWith("zh")
      : /\p{Script=Han}/u.test(
          source.title ?? source.caption ?? source.description ?? "",
        );
    const lead = chinese
      ? ["精彩瞬间", "换个角度", "片段回顾", "发现细节", "今日精选"]
      : [
          "A closer look",
          "Another angle",
          "Highlights",
          "In detail",
          "Today’s pick",
        ];
    const text =
      source.title || source.caption || source.description || lead[0];
    const tagsOnly = action === aiCandidateActionSchema.enum.tag_candidates;
    const titlesOnly = action === aiCandidateActionSchema.enum.title_candidates;
    const candidates = lead.slice(0, candidateCount);
    if (platform === platformSchema.enum.tiktok) {
      return {
        platform,
        candidates: candidates.map((prefix) => ({
          copy: tagsOnly
            ? { hashtags: [prefix] }
            : {
                caption: `${prefix} · ${text}`.slice(0, 2200),
                ...(!titlesOnly && { hashtags: [prefix] }),
              },
        })),
      };
    }
    return {
      platform,
      candidates: candidates.map((prefix) => ({
        copy: tagsOnly
          ? { tags: [prefix] }
          : {
              title: `${prefix} · ${text}`.slice(0, 100),
              ...(!titlesOnly && { description: text, tags: [prefix] }),
            },
      })),
    };
  });
  return { outputs };
}

function checkMockAi(owner: string, cost: number) {
  if (!aiServiceEnabled())
    throw new ApiFailure(
      ERROR_CODES.AI_SERVICE_DISABLED,
      "AI service is disabled",
    );
  if (!getMockAuth().allowAttempt(`ai:${owner}`))
    throw new ApiFailure(ERROR_CODES.RATE_LIMITED, "Too many requests");
  checkMockBudget(owner, cost);
}

function mockError(error: unknown) {
  if (!(error instanceof ApiFailure)) throw error;
  return failure(error.code, error.message);
}

export function mockCandidates(owner: string, input: AiCandidatesInput) {
  try {
    checkMockAi(owner, input.platforms.length * input.candidateCount);
    return ok(generate(input));
  } catch (error) {
    return mockError(error);
  }
}

export async function mockDraftCandidates(
  owner: string,
  input: AiDraftCandidatesInput,
) {
  try {
    requireMockBatch(owner, input.batchId);
    checkMockAi(owner, input.targets.length * input.candidateCount);
    return ok(
      await generateDraftCandidates(
        input,
        async (target) => readMockBatchDraft(owner, input.batchId, target),
        async (item) => generate(item),
      ),
    );
  } catch (error) {
    return mockError(error);
  }
}
