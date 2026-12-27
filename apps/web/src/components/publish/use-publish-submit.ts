"use client";

import {
  ERROR_CODES,
  type PublishTarget,
  platformSchema,
  type SocialAccount,
} from "@tikhub/shared";
import { useRef, useState } from "react";
import { reportClientError } from "@/lib/client-errors";
import { useWorkspaceAction, type WorkspaceError } from "@/lib/workspace-api";
import { type EditorRow, targetEdit } from "./publish-editor-model";
import { publishTargets, submitWriteError } from "./publish-target-api";

type PublishIssue = {
  id: string;
  mediaId: string;
  accountId?: string;
  code: WorkspaceError;
};

function targetKey(mediaId: string, accountId: string) {
  return JSON.stringify([mediaId, accountId]);
}

export function usePublishSubmit(onChange: () => void) {
  const request = useWorkspaceAction();
  const batch = useRef<{ mediaKey: string; id: string } | undefined>(undefined);
  const ids = useRef(new Map<string, string>());
  const [issues, setIssues] = useState<PublishIssue[]>([]);
  const [submitted, setSubmitted] = useState<number>();
  const [limitExceeded, setLimitExceeded] = useState(false);

  function reset() {
    batch.current = undefined;
    ids.current.clear();
  }

  function publish(
    rows: EditorRow[],
    accounts: SocialAccount[],
    onSubmitted: (targets: PublishTarget[]) => void,
  ) {
    void request.run(async () => {
      setSubmitted(undefined);
      setIssues([]);
      const count = rows.reduce(
        (total, { form }) => total + form.accountIds.length,
        0,
      );
      setLimitExceeded(count > platformSchema.options.length);
      if (count > platformSchema.options.length || !rows.length) {
        if (count > platformSchema.options.length) {
          reportClientError("VALIDATION", "publish");
        }
        return;
      }
      const accountById = new Map(
        accounts.map((account) => [account.id, account]),
      );
      const nextIssues: PublishIssue[] = [];
      const entries = rows.flatMap(({ mediaId, form }) => {
        if (!form.accountIds.length)
          nextIssues.push({
            id: mediaId,
            mediaId,
            code: ERROR_CODES.VALIDATION_ERROR,
          });
        return form.accountIds.flatMap((accountId) => {
          const key = targetKey(mediaId, accountId);
          const id = ids.current.get(key) ?? crypto.randomUUID();
          ids.current.set(key, id);
          const platform = accountById.get(accountId)?.platform;
          if (!platform) {
            nextIssues.push({
              id,
              mediaId,
              accountId,
              code: ERROR_CODES.NOT_FOUND,
            });
            return [];
          }
          const edit = targetEdit(form, platform, accountId);
          const target = {
            id,
            mediaFileId: mediaId,
            socialAccountId: accountId,
            ...edit,
          };
          const error = submitWriteError(target);
          if (error) {
            nextIssues.push({ id, mediaId, accountId, code: error });
            return [];
          }
          return [{ key, target }];
        });
      });
      if (nextIssues.length || !entries.length) {
        if (
          nextIssues.some(
            (issue) => issue.code === ERROR_CODES.VALIDATION_ERROR,
          )
        ) {
          reportClientError("VALIDATION", "publish");
        }
        setIssues(nextIssues);
        return;
      }

      const mediaKey = [
        ...new Set(entries.map((entry) => entry.target.mediaFileId)),
      ]
        .sort()
        .join(",");
      const batchId =
        batch.current?.mediaKey === mediaKey
          ? batch.current.id
          : crypto.randomUUID();
      if (batch.current?.mediaKey !== mediaKey) {
        ids.current = new Map(
          [...ids.current].filter(([key]) =>
            entries.some((entry) => entry.key === key),
          ),
        );
      }
      batch.current = { mediaKey, id: batchId };
      const entriesById = new Map(
        entries.map((entry) => [entry.target.id, entry]),
      );
      const result = await publishTargets(
        batchId,
        entries.map((entry) => entry.target),
      );
      const sent: PublishTarget[] = [];
      for (const item of result.results) {
        const entry = entriesById.get(item.id);
        if (!entry) continue;
        if ("target" in item && item.target) {
          sent.push(item.target);
          ids.current.delete(entry.key);
        } else {
          nextIssues.push({
            id: item.id,
            mediaId: entry.target.mediaFileId,
            accountId: entry.target.socialAccountId,
            code:
              "error" in item ? item.error.code : ERROR_CODES.INTERNAL_ERROR,
          });
        }
      }
      if (sent.length === entries.length && !nextIssues.length) {
        reset();
      }
      setIssues(nextIssues);
      setSubmitted(sent.length || undefined);
      onChange();
      if (sent.length) onSubmitted(sent);
    });
  }

  return {
    ...request,
    issues,
    submitted,
    limitExceeded,
    publish,
    reset,
  };
}
