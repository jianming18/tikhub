"use client";

import { apiErrorSchema, ERROR_CODES } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Button } from "@/components/shadcn/button";
import { BusinessError } from "@/components/workspace/workspace-ui";
import { fallbackErrorCode } from "@/lib/api-fetch";
import { classifyFetchError, reportClientError } from "@/lib/client-errors";
import type { WorkspaceError } from "@/lib/workspace-api";

export function ReportExport({
  url,
  label,
  size = "xs",
}: {
  url: string;
  label?: string;
  size?: "xs" | "sm";
}) {
  const t = useTranslations("Business");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<WorkspaceError>();
  const running = useRef(false);

  async function download() {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setError(undefined);
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => undefined);
        const parsed = apiErrorSchema.safeParse(payload);
        reportClientError("INVALID_RESPONSE");
        setError(
          parsed.success
            ? parsed.data.error.code
            : fallbackErrorCode(response.status),
        );
        return;
      }
      const filename = /filename="([^"]+)"/.exec(
        response.headers.get("Content-Disposition") ?? "",
      )?.[1];
      if (
        !filename ||
        !response.headers.get("Content-Type")?.startsWith("text/csv")
      ) {
        reportClientError("INVALID_RESPONSE");
        setError(ERROR_CODES.INTERNAL_ERROR);
        return;
      }
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (cause) {
      const code = classifyFetchError(cause);
      if (code) reportClientError(code);
      setError("NETWORK");
    } finally {
      running.current = false;
      setPending(false);
    }
  }

  const message = error
    ? t.has(`errors.${error}`)
      ? t(`errors.${error}`)
      : t("errors.INTERNAL_ERROR")
    : undefined;

  return (
    <div className="flex min-w-0 flex-col items-start gap-[4px]">
      <Button
        size={size === "xs" ? "sm" : "default"}
        className={size === "xs" ? "text-xs" : undefined}
        variant="outline"
        aria-busy={pending}
        disabled={!!pending}
        onClick={() => void download()}
      >
        {label ?? t("exportCsv")}
      </Button>
      {message && (
        <div role="alert">
          <BusinessError title={message} error={error} />
        </div>
      )}
    </div>
  );
}
