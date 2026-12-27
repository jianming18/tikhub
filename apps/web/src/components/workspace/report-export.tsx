"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Button } from "@/components/shadcn/button";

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
  const running = useRef(false);

  async function download() {
    if (running.current) return;
    running.current = true;
    setPending(true);
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) return;
      const filename = /filename="([^"]+)"/.exec(
        response.headers.get("Content-Disposition") ?? "",
      )?.[1];
      if (
        !filename ||
        !response.headers.get("Content-Type")?.startsWith("text/csv")
      )
        throw new Error("Missing CSV attachment");
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch {
      // Errors are recorded in the log center.
    } finally {
      running.current = false;
      setPending(false);
    }
  }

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
    </div>
  );
}
