"use client";
import * as A from "@radix-ui/react-avatar";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

export function AvatarRoot({
  className,
  ...props
}: ComponentProps<typeof A.Root>) {
  return (
    <A.Root
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-sm",
        className,
      )}
      {...props}
    />
  );
}

export function AvatarImage({
  className,
  ...props
}: ComponentProps<typeof A.Image>) {
  return (
    <A.Image className={cn("size-full object-cover", className)} {...props} />
  );
}

export function AvatarFallback({
  className,
  ...props
}: ComponentProps<typeof A.Fallback>) {
  return (
    <A.Fallback
      className={cn(
        "inline-flex size-full items-center justify-center rounded-full bg-muted text-sm",
        className,
      )}
      {...props}
    />
  );
}
