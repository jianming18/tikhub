"use client";

import { mediaListItemSchema } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useWorkspaceQuery } from "@/lib/workspace-api";

export function MediaLabel({ id }: { id: string }) {
  const t = useTranslations("Publish");
  const media = useWorkspaceQuery(
    `/api/media/${encodeURIComponent(id)}`,
    mediaListItemSchema,
  );
  return (
    media.data?.originalFilename ?? (media.loading ? t("loadingMedia") : id)
  );
}
