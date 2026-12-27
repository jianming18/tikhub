"use client";
import * as T from "@radix-ui/react-tooltip";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";
export const TooltipProvider = T.Provider,
  Tooltip = T.Root,
  TooltipTrigger = T.Trigger;
export function TooltipContent({
  className,
  sideOffset = 6,
  ...props
}: ComponentProps<typeof T.Content>) {
  return (
    <T.Portal>
      <T.Content
        sideOffset={sideOffset}
        className={cn(
          "z-[400] max-w-xs rounded-control bg-primary px-3 py-2 text-sm text-primary-foreground wrap-anywhere",
          className,
        )}
        {...props}
      />
    </T.Portal>
  );
}
