import {
  type AiGenerateInput,
  aiActionSchema,
  copyTextLimits,
  ERROR_CODES,
} from "@tikhub/shared";
import { aiServiceEnabled } from "./admin-settings";
import { getMockAuth, type MockActor } from "./auth";
import { failure, ok } from "./workspace";

export function getAiSettings() {
  return ok({ aiEnabled: aiServiceEnabled() });
}

export function generateCopy(
  actor: MockActor,
  { field, action, content }: AiGenerateInput,
) {
  if (!aiServiceEnabled())
    return failure(ERROR_CODES.AI_SERVICE_DISABLED, "AI service is disabled");
  if (!getMockAuth().allowAttempt(`ai:${actor.userId}`))
    return failure(ERROR_CODES.RATE_LIMITED, "Too many requests");
  const chinese = /\p{Script=Han}/u.test(content);
  if (field === "tags") {
    if (action === aiActionSchema.enum.translate)
      return ok({
        text: chinese ? "travel,photography,daily life" : "旅行,摄影,日常生活",
      });
    const tags = content
      .split(/[,，]/)
      .map((tag) => tag.trim().replace(/^#+/, ""))
      .filter(Boolean);
    const topic = tags[0];
    if (!topic) return failure(ERROR_CODES.VALIDATION_ERROR, "Missing tags");
    const additions = chinese
      ? [`${topic}技巧`, `${topic}分享`, `${topic}灵感`]
      : [`${topic} tips`, `${topic} ideas`, `${topic} highlights`];
    for (const tag of additions) {
      if (
        !tags.includes(tag) &&
        [...tags, tag].join(",").length <= copyTextLimits.tags
      )
        tags.push(tag);
    }
    return ok({ text: tags.join(",") });
  }
  const title = field === "title";
  const text =
    action === aiActionSchema.enum.translate
      ? chinese
        ? title
          ? "A Moment Worth Sharing"
          : "Take a closer look at this moment and tell us what stood out."
        : title
          ? "值得分享的精彩瞬间"
          : "一起看看这段精彩瞬间，欢迎留言说说你最喜欢的细节。"
      : chinese
        ? title
          ? `精彩瞬间 · ${content}`
          : `${content}。一起回顾精彩细节，你最喜欢哪个片段？`
        : title
          ? `A closer look: ${content}`
          : `${content} Take a closer look at the details and tell us your favorite moment.`;
  return ok({ text: text.slice(0, copyTextLimits[field]).trimEnd() });
}
