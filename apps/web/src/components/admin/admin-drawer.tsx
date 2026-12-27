"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { useOverlayFocus } from "@/components/shadcn/use-overlay-focus";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";

export function AdminDrawer({
  nested,
  onClose,
  title,
  children,
}: {
  nested: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  useOverlayFocus();
  const common = useTranslations("Business");
  const body = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  // 子弹窗关闭后，优先将焦点归还给抽屉内的触发控件。
  useLayoutEffect(() => {
    if (!nested) return;
    const trigger = document.activeElement;
    if (!(trigger instanceof HTMLElement) || !body.current?.contains(trigger))
      return;
    returnFocusRef.current = trigger;
  }, [nested]);
  return (
    <OverlayPanel
      sheet
      size="lg"
      closeLabel={common("close")}
      open
      onClose={onClose}
      dismissOnEscape={!nested}
      dismissOnOutside={!nested}
      initialFocusRef={returnFocusRef}
      title={title}
    >
      <div ref={body}>{children}</div>
    </OverlayPanel>
  );
}
