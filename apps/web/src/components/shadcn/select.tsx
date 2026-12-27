"use client";
import * as S from "@radix-ui/react-select";
import { IconCheck, IconChevronDown } from "@tabler/icons-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";
export const Select = S.Root,
  SelectValue = S.Value;
export function SelectTrigger({
  children,
  className,
  ...props
}: ComponentProps<typeof S.Trigger>) {
  return (
    <S.Trigger
      className={cn(
        "flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-control border border-solid border-border bg-panel px-3 text-sm text-foreground hover:border-hover disabled:opacity-50 [&>span]:truncate",
        className,
      )}
      {...props}
    >
      {children}
      <S.Icon asChild>
        <IconChevronDown size={16} />
      </S.Icon>
    </S.Trigger>
  );
}
export function SelectContent({
  children,
  className,
  position = "popper",
  sideOffset = 4,
  ...props
}: ComponentProps<typeof S.Content>) {
  return (
    <S.Portal>
      <S.Content
        position={position}
        sideOffset={sideOffset}
        className={cn(
          "z-[350] max-h-[var(--radix-select-content-available-height)] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-control border border-solid border-border bg-panel text-foreground shadow-panel",
          className,
        )}
        {...props}
      >
        <S.Viewport className="p-1">{children}</S.Viewport>
      </S.Content>
    </S.Portal>
  );
}
export function SelectItem({
  children,
  className,
  ...props
}: ComponentProps<typeof S.Item>) {
  return (
    <S.Item
      className={cn(
        "flex cursor-pointer items-center justify-between gap-3 rounded-control px-3 py-2 text-sm data-disabled:opacity-50 data-highlighted:bg-muted data-[state=checked]:bg-selected",
        className,
      )}
      {...props}
    >
      <S.ItemText>{children}</S.ItemText>
      <S.ItemIndicator>
        <IconCheck size={16} />
      </S.ItemIndicator>
    </S.Item>
  );
}
