"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { WorkspaceConfirm } from "./workspace-ui";

export function useDiscardGuard(
  name: string,
  dirty: boolean,
  pending: boolean,
) {
  const t = useTranslations("Business");
  const [exit, setExit] = useState<() => void>();
  return {
    confirming: Boolean(exit),
    request(action: () => void) {
      if (pending || exit) return;
      if (dirty) setExit(() => action);
      else action();
    },
    dialog: exit && (
      <WorkspaceConfirm
        title={t("discardTitle")}
        body={t("discardBody", { name })}
        confirm={t("discard")}
        busy={pending}
        onClose={() => setExit(undefined)}
        onConfirm={() => {
          setExit(undefined);
          exit();
        }}
      />
    ),
  };
}
