"use client";
import { IconX } from "@tabler/icons-react";
import {
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/cn";
import { AvatarFallback, AvatarImage, AvatarRoot } from "./avatar";
import { Button } from "./button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "./dialog";
import { SheetContent } from "./sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./tooltip";

export function ToolbarSlot({
  target,
  children,
}: {
  target: string;
  children: ReactNode;
}) {
  const [host, setHost] = useState<Element | null>(null);
  useLayoutEffect(() => {
    setHost(document.querySelector(target));
  }, [target]);
  return host ? createPortal(children, host) : null;
}

export function TableViewport({
  minWidth,
  maxHeight,
  style,
  className,
  children,
  ...props
}: ComponentProps<"div"> & { minWidth: string | number; maxHeight?: string }) {
  return (
    <div
      className={cn("min-w-0 max-w-full overflow-auto", className)}
      style={{ maxHeight, ...style }}
      {...props}
    >
      <div style={{ minWidth }}>{children}</div>
    </div>
  );
}

export function Hint({
  children,
  label,
  position,
}: {
  children: ReactElement;
  label: ReactNode;
  position?: "right";
}) {
  return (
    <TooltipProvider delayDuration={0}>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side={position}>{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export function OverlayPanel({
  open,
  onClose,
  title,
  children,
  size,
  sheet,
  closeLabel,
  showCloseButton = true,
  dismissOnEscape = true,
  dismissOnOutside = true,
  initialFocusRef,
  onAfterClose,
  onKeyDown,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  size?: "lg" | "md";
  sheet?: boolean;
  closeLabel?: string;
  showCloseButton?: boolean;
  dismissOnEscape?: boolean;
  dismissOnOutside?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  onAfterClose?: () => void;
  onKeyDown?: ComponentProps<typeof DialogContent>["onKeyDown"];
}) {
  const opener = useRef<HTMLElement | null>(null);
  const Content = sheet ? SheetContent : DialogContent;
  return (
    <Dialog
      open={open}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Content
        aria-describedby={undefined}
        className={size === "lg" ? "w-[min(48rem,90vw)]" : undefined}
        showCloseButton={false}
        onKeyDown={onKeyDown}
        onEscapeKeyDown={(e) => {
          if (!dismissOnEscape || e.isComposing) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (!dismissOnOutside) e.preventDefault();
        }}
        onOpenAutoFocus={(e) => {
          if (document.activeElement instanceof HTMLElement)
            opener.current = document.activeElement;
          const target = initialFocusRef?.current;
          if (target?.isConnected && !(target as HTMLButtonElement).disabled) {
            e.preventDefault();
            target.focus();
            // 遮罩按下时打开确认层，浏览器后续的默认聚焦可能让按钮失焦。
            requestAnimationFrame(() => {
              if (
                target.isConnected &&
                document.activeElement === document.body
              )
                target.focus({ preventScroll: true });
            });
          }
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (onAfterClose) onAfterClose();
          else if (
            opener.current?.isConnected &&
            (document.activeElement === document.body ||
              !document.activeElement?.isConnected)
          )
            opener.current.focus({ preventScroll: true });
        }}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <DialogTitle>{title}</DialogTitle>
          {showCloseButton && (
            <DialogClose asChild>
              <Button variant="ghost" size="icon" aria-label={closeLabel}>
                <IconX size={18} />
              </Button>
            </DialogClose>
          )}
        </div>
        {children}
      </Content>
    </Dialog>
  );
}

export function RemoteImage({
  alt,
  ...props
}: ComponentProps<"img"> & { alt: string }) {
  // biome-ignore lint/performance/noImgElement: 远程头像和封面由平台托管，需要原始地址和失败回退。
  return <img alt={alt} referrerPolicy="no-referrer" {...props} />;
}
export function Avatar({
  src,
  alt = "",
  size = 36,
  name,
  fallbackClass,
}: {
  src?: string | null;
  name?: string | null;
  alt?: string;
  size?: number;
  fallbackClass?: string;
}) {
  return (
    <AvatarRoot style={{ width: size, height: size }}>
      {src ? (
        <AvatarImage alt={alt} src={src} referrerPolicy="no-referrer" />
      ) : null}
      <AvatarFallback className={fallbackClass}>
        {name?.slice(0, 1) || "–"}
      </AvatarFallback>
    </AvatarRoot>
  );
}
export function ExpandableText({
  children,
  maxHeight,
  showLabel,
  hideLabel,
}: {
  children: ReactNode;
  maxHeight: number;
  showLabel: string;
  hideLabel: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [overflow, setOverflow] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      setOverflow(el.scrollHeight > maxHeight),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [maxHeight]);
  return (
    <div>
      <div
        className="overflow-hidden"
        style={{ maxHeight: expanded ? undefined : maxHeight }}
      >
        <div ref={ref}>{children}</div>
      </div>
      {overflow && (
        <Button
          variant="ghost"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? hideLabel : showLabel}
        </Button>
      )}
    </div>
  );
}
