"use client";

import { IconLanguage, IconSparkles } from "@tabler/icons-react";
import {
  type AiGenerateInput,
  aiActionSchema,
  aiFieldSchema,
  aiGenerateSchema,
  aiTextSchema,
  copyTextLimits,
  ERROR_CODES,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useReducer, useState } from "react";
import { Button } from "@/components/shadcn/button";
import { Hint } from "@/components/shadcn/workspace-elements";
import {
  jsonMutation,
  useWorkspaceAction,
  workspaceRequest,
} from "@/lib/workspace-api";
import { candidateReducer } from "./ai-candidate";

type AiAction = AiGenerateInput["action"];
const { translate, expand } = aiActionSchema.enum;
const actions = [
  { action: translate, icon: IconLanguage },
  { action: expand, icon: IconSparkles },
];

export function useFieldAi(
  field: AiGenerateInput["field"],
  content: string,
  enabled: boolean | undefined,
  apply: (text: string) => void,
) {
  const t = useTranslations("Publish");
  const [active, setActive] = useState<AiAction>();
  const request = useWorkspaceAction();
  const [state, dispatch] = useReducer(candidateReducer, {});
  const { candidate, undo } = state;
  const length = content.trim().length;
  const reason =
    enabled === false || request.error === ERROR_CODES.AI_SERVICE_DISABLED
      ? t("aiDisabled")
      : enabled === undefined
        ? t("aiUnavailable")
        : length === 0
          ? t("aiEmpty")
          : length > copyTextLimits[field]
            ? t(
                field === aiFieldSchema.enum.title
                  ? "titleError"
                  : field === aiFieldSchema.enum.tags
                    ? "tagsError"
                    : "descriptionError",
              )
            : undefined;

  function run(action: AiAction) {
    if (reason || request.pending) return;
    void request.run(async () => {
      setActive(action);
      try {
        const input = aiGenerateSchema.parse({ field, action, content });
        const { text } = await workspaceRequest(
          "/api/ai/generate",
          aiTextSchema,
          jsonMutation("POST", input),
        );
        dispatch({ type: "generated", source: content, text });
      } finally {
        setActive(undefined);
      }
    });
  }

  return {
    buttons: (
      <div className="flex shrink-0 items-center gap-1">
        {actions.map(({ action, icon: Icon }) => {
          const actionLabel = t(`aiActions.${action}`);
          return (
            <Hint key={action} label={reason ?? actionLabel}>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7 text-muted-foreground hover:text-foreground aria-disabled:cursor-default aria-disabled:text-muted-foreground/50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground/50"
                type="button"
                aria-label={actionLabel}
                aria-disabled={!!reason || request.pending}
                aria-busy={active === action}
                onClick={() => run(action)}
              >
                {active === action ? (
                  <span className="size-3.5 rounded-full border-2 border-solid border-current border-r-transparent motion-safe:animate-spin" />
                ) : (
                  <Icon size={15} aria-hidden="true" />
                )}
              </Button>
            </Hint>
          );
        })}
      </div>
    ),
    error: null,
    comparison: candidate && (
      <div
        data-editor-panel=""
        className="min-w-0 rounded-panel border border-solid border-border bg-panel p-3"
      >
        <div className="flex min-w-0 flex-col gap-2">
          <div className="m-0 text-sm font-semibold">{t("aiCandidate")}</div>
          {candidate.source !== content && (
            <div className="m-0 text-xs text-muted-foreground">
              {t("aiSourceChanged")}
            </div>
          )}
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <div>
              <div className="m-0 text-xs text-muted-foreground">
                {t("aiCurrent")}
              </div>
              <div className="m-0 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
                {content || t("aiEmpty")}
              </div>
            </div>
            <div>
              <div className="m-0 text-xs text-muted-foreground">
                {t("aiSuggestion")}
              </div>
              <div className="m-0 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
                {candidate.text}
              </div>
            </div>
          </div>
          <div className="flex min-w-0 items-center flex-wrap gap-4">
            <Button
              size="sm"
              variant="outline"
              type="button"
              onClick={() => {
                dispatch({ type: "adopt", current: content });
                apply(candidate.text);
              }}
            >
              {t("aiAdopt")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              type="button"
              onClick={() => dispatch({ type: "discard" })}
            >
              {t("aiDiscard")}
            </Button>
          </div>
        </div>
      </div>
    ),
    undo: undo && undo.adopted === content && (
      <Button
        size="sm"
        variant="outline"
        type="button"
        onClick={() => {
          apply(undo.previous);
          dispatch({ type: "undo" });
        }}
      >
        {t("aiUndo")}
      </Button>
    ),
    edited: () => {
      request.clear();
      dispatch({ type: "edited" });
    },
  };
}
