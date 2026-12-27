"use client";
import * as T from "@radix-ui/react-tabs";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";
export const Tabs = T.Root;
export function TabsList({
  className,
  ...props
}: ComponentProps<typeof T.List>) {
  return (
    <T.List
      className={cn(
        "inline-flex gap-1 rounded-control bg-muted p-1 data-[orientation=vertical]:flex-col",
        className,
      )}
      {...props}
    />
  );
}
export function TabsTrigger({
  className,
  ...props
}: ComponentProps<typeof T.Trigger>) {
  return (
    <T.Trigger
      className={cn(
        "cursor-pointer rounded-control border-0 bg-transparent px-3 py-2 text-sm text-muted-foreground data-[state=active]:bg-panel data-[state=active]:text-foreground disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
export function TabsContent({
  className,
  ...props
}: ComponentProps<typeof T.Content>) {
  return <T.Content className={cn("mt-3 min-w-0", className)} {...props} />;
}
