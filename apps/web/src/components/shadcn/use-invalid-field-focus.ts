"use client";

import { useRef } from "react";
import { reportClientError } from "@/lib/client-errors";

export function useInvalidFieldFocus() {
  const scheduled = useRef(false);
  return (scope: HTMLElement) => {
    reportClientError("VALIDATION");
    // 同一次全部保存会依次校验多个表单，仅首个失败组在错误渲染后移动焦点。
    if (scheduled.current) return;
    scheduled.current = true;
    requestAnimationFrame(() => {
      scheduled.current = false;
      scope
        .querySelector<HTMLElement>(
          'input[aria-invalid="true"],textarea[aria-invalid="true"],[data-error] input:not([type="hidden"]),[data-error] button:not(:disabled)',
        )
        ?.focus();
    });
  };
}
