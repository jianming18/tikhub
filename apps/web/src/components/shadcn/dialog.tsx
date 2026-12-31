"use client";
import * as D from "@radix-ui/react-dialog";
import { IconX } from "@tabler/icons-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";
import { Button } from "./button";
export const Dialog = D.Root,
  DialogTrigger = D.Trigger,
  DialogClose = D.Close;
const overlayStyle =
  "fixed inset-0 z-[300] bg-foreground/40 backdrop-blur-[2px]";
const dialogStyle =
  "scrollbar-none fixed left-1/2 top-1/2 z-[300] max-h-[90vh] w-[min(32rem,90vw)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto overscroll-contain rounded-dialog surface-overlay p-6 text-foreground wrap-anywhere";
export function DialogContent({
  children,
  className,
  showCloseButton = true,
  closeLabel = "关闭",
  ...props
}: ComponentProps<typeof D.Content> & {
  showCloseButton?: boolean;
  closeLabel?: string;
}) {
  return (
    <D.Portal>
      <D.Overlay className={overlayStyle} />
      <D.Content className={cn(dialogStyle, className)} {...props}>
        {children}
        {showCloseButton && (
          <D.Close asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={closeLabel}
              className="absolute right-3 top-3"
            >
              <IconX size={18} />
            </Button>
          </D.Close>
        )}
      </D.Content>
    </D.Portal>
  );
}
export function DialogTitle({
  className,
  ...props
}: ComponentProps<typeof D.Title>) {
  return (
    <D.Title
      className={cn("m-0 text-lg font-semibold", className)}
      {...props}
    />
  );
}
export function DialogDescription({
  className,
  ...props
}: ComponentProps<typeof D.Description>) {
  return (
    <D.Description
      className={cn("m-0 text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}
