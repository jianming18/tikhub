"use client";

import {
  type PublishTarget,
  platformSchema,
  type SocialAccount,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/shadcn/button";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import { BusinessError } from "@/components/workspace/workspace-ui";
import { MediaLabel } from "./media-label";
import type { EditorRow } from "./publish-editor-model";
import type { usePublishSubmit } from "./use-publish-submit";

function TargetLabel({
  rows,
  accounts,
  mediaId,
  accountId,
}: {
  rows: EditorRow[];
  accounts: SocialAccount[];
  mediaId?: string;
  accountId?: string;
}) {
  const name = rows.find((row) => row.mediaId === mediaId)?.filename;
  const account =
    accounts.find(({ id }) => id === accountId)?.displayName ?? accountId;
  return (
    <>
      {mediaId &&
        (name && name !== mediaId ? name : <MediaLabel id={mediaId} />)}
      {mediaId && account && " × "}
      {account}
    </>
  );
}

export function EditorActions({
  operation,
  rows,
  accounts,
  onSubmitted,
  schedule,
}: {
  operation: ReturnType<typeof usePublishSubmit>;
  rows: EditorRow[];
  accounts: SocialAccount[];
  onSubmitted: (targets: PublishTarget[]) => void;
  schedule?: ReactNode;
}) {
  const t = useTranslations("Publish");
  const common = useTranslations("Business");
  const { pending, issues, submitted, error, limitExceeded } = operation;
  const publishButton = useRef<HTMLButtonElement>(null);
  const dismissButton = useRef<HTMLButtonElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [dismissedAttempt, setDismissedAttempt] = useState(0);
  const hasFeedback =
    !pending && (limitExceeded || !!error || issues.length > 0 || !!submitted);
  const feedbackOpen = hasFeedback && dismissedAttempt < attempt;
  const onlyMissingTargets =
    !limitExceeded &&
    !error &&
    !submitted &&
    issues.length > 0 &&
    issues.every((issue) => !issue.accountId);
  const closeFeedback = () => setDismissedAttempt(attempt);

  return (
    <>
      <OverlayPanel
        open={feedbackOpen}
        size="md"
        title={t(onlyMissingTargets ? "targets" : "preflight")}
        closeLabel={common("close")}
        initialFocusRef={dismissButton}
        onClose={closeFeedback}
        onAfterClose={() => publishButton.current?.focus()}
      >
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex min-w-0 flex-col gap-3">
            {limitExceeded && (
              <div className="text-sm text-destructive" role="alert">
                {t("targetLimit", { count: platformSchema.options.length })}
              </div>
            )}
            <BusinessError error={error} />
            {issues.map(({ id, mediaId, accountId, code }) => (
              <div className="flex min-w-0 flex-col gap-[4px]" key={id}>
                {accountId && (
                  <div className="m-0 text-sm font-semibold">
                    <TargetLabel
                      rows={rows}
                      accounts={accounts}
                      mediaId={mediaId}
                      accountId={accountId}
                    />
                  </div>
                )}
                {accountId ? (
                  <BusinessError error={code} />
                ) : (
                  <p className="m-0 text-sm" role="alert">
                    {t("targetsError")}
                  </p>
                )}
              </div>
            ))}
            {!!submitted && (
              <p className="m-0 text-sm" role="status">
                {t("queuedNotice", { count: submitted })}
              </p>
            )}
          </div>
          <div className="flex justify-end">
            <Button ref={dismissButton} onClick={closeFeedback}>
              {common("close")}
            </Button>
          </div>
        </div>
      </OverlayPanel>
      <div className="flex w-full shrink-0 flex-wrap items-center justify-center gap-6 whitespace-nowrap [overflow-wrap:anywhere] max-[48em]:gap-2 max-[48em]:[&_label]:text-xs [&_button]:max-w-full">
        <div className="flex min-w-0 flex-wrap items-center justify-center gap-6 whitespace-nowrap">
          {schedule}
          <Button
            ref={publishButton}
            className="h-9 min-w-[clamp(5.5rem,6vw,7.5rem)]"
            aria-busy={pending}
            disabled={!rows.length || !!pending}
            onClick={() => {
              setAttempt((value) => value + 1);
              operation.publish(rows, accounts, onSubmitted);
            }}
          >
            {t("preflight")}
          </Button>
        </div>
      </div>
    </>
  );
}

export function remainingRows(rows: EditorRow[], targets: PublishTarget[]) {
  return rows.flatMap((row) => {
    const sent = new Set(
      targets
        .filter(({ mediaFileId }) => mediaFileId === row.mediaId)
        .map(({ socialAccountId }) => socialAccountId),
    );
    if (!sent.size) return [row];
    const accountIds = row.form.accountIds.filter((id) => !sent.has(id));
    return accountIds.length
      ? [{ ...row, form: { ...row.form, accountIds } }]
      : [];
  });
}
