"use client";
import * as S from "@radix-ui/react-switch";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";
export function Switch({ className, ...props }: ComponentProps<typeof S.Root>) {
  return (
    <S.Root
      className={cn(
        "inline-flex h-5 w-10 shrink-0 cursor-pointer items-center rounded-full border-0 bg-muted-foreground p-0.5 transition-colors data-[state=checked]:bg-primary disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <S.Thumb className="size-4 rounded-full bg-panel transition-transform data-[state=checked]:translate-x-5" />
    </S.Root>
  );
}
