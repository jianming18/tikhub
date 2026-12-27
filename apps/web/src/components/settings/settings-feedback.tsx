"use client";

import { useTranslations } from "next-intl";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/shadcn/button";

export function DiscardSettings({
  onDiscard,
  pending,
}: {
  onDiscard: () => void;
  pending: boolean;
}) {
  const t = useTranslations("Settings");
  return (
    <>
      <Button
        variant="outline"
        type="button"
        disabled={pending}
        onClick={(event) => {
          const form = event.currentTarget.form;
          onDiscard();
          form
            ?.querySelector<HTMLInputElement>('input:not([type="hidden"])')
            ?.focus();
        }}
      >
        {t("discardChanges")}
      </Button>
      <div className="m-0 text-xs text-muted-foreground" role="status">
        {t("unsavedChanges")}
      </div>
    </>
  );
}

export function useSettingsGroup() {
  const ref = useRef<HTMLFormElement>(null);
  const [status, report] = useState({ dirty: false, pending: false });
  return { ref, report, ...status };
}
export type SettingsGroup = ReturnType<typeof useSettingsGroup>;
export function useGroupStatus(
  { report }: SettingsGroup,
  dirty: boolean,
  pending: boolean,
) {
  useLayoutEffect(() => {
    report({ dirty, pending });
  }, [report, dirty, pending]);
}
