"use client";
import * as C from "@radix-ui/react-checkbox";
import { IconCheck, IconMinus } from "@tabler/icons-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

export function Checkbox({
  className,
  ...props
}: ComponentProps<typeof C.Root>) {
  return (
    <C.Root
      className={cn(
        "inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border border-solid border-border bg-panel text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary",
        className,
      )}
      {...props}
    >
      <C.Indicator className="flex items-center justify-center text-current">
        {props.checked === "indeterminate" ? (
          <IconMinus size={12} stroke={2.5} aria-hidden />
        ) : (
          <IconCheck size={12} stroke={2.5} aria-hidden />
        )}
      </C.Indicator>
    </C.Root>
  );
}
