import type { ReactNode, Ref } from "react";
import { cn } from "@/lib/cn";

export function AdminStats({
  children,
  compact,
  borderless,
  ref,
}: {
  children: ReactNode;
  compact?: boolean;
  borderless?: boolean;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      className={cn(
        "@container min-w-0 tabular-nums",
        !borderless &&
          "rounded-panel border border-solid border-border bg-panel",
      )}
      ref={ref}
    >
      <div
        className="grid grid-cols-4 @max-[52rem]:grid-cols-2 @max-[19rem]:grid-cols-1 [&>article]:row-span-3 [&>article]:grid [&>article]:min-w-0 [&>article]:grid-cols-[minmax(0,1fr)] [&>article]:grid-rows-subgrid [&>article]:items-start [&>article]:gap-y-1 [&>article]:px-4 [&>article]:py-3 [&>article]:[overflow-wrap:anywhere] [&>article+article]:border-s [&>article+article]:border-solid [&>article+article]:border-border @max-[52rem]:[&>article:nth-child(odd)]:border-s-0 @max-[52rem]:[&>article:nth-child(n+3)]:border-t @max-[52rem]:[&>article:nth-child(n+3)]:border-solid @max-[52rem]:[&>article:nth-child(n+3)]:border-border @max-[26rem]:[&>article]:px-3 @max-[26rem]:[&>article]:py-2.5 @max-[19rem]:[&>article+article]:border-s-0 @max-[19rem]:[&>article+article]:border-t @max-[19rem]:[&>article+article]:border-solid @max-[19rem]:[&>article+article]:border-border [&>article>:first-child]:text-sm [&>article>:first-child]:font-semibold [&>article>:first-child]:leading-normal [&>article>div>strong]:text-[1.75rem] [&>article>div>strong]:font-semibold [&>article>div>strong]:leading-9 @max-[26rem]:[&>article>div>strong]:text-[1.375rem] @max-[26rem]:[&>article>div>strong]:leading-[1.875rem] [&>article>strong]:text-[1.75rem] [&>article>strong]:font-semibold [&>article>strong]:leading-9 @max-[26rem]:[&>article>strong]:text-[1.375rem] @max-[26rem]:[&>article>strong]:leading-[1.875rem] [&>article_small]:block [&>article_small]:text-xs [&>article_small]:leading-normal [&>article_small]:text-muted-foreground data-[compact]:[&>article]:row-span-2 data-[compact]:[&>article]:py-2.5"
        data-compact={compact || undefined}
      >
        {children}
      </div>
    </div>
  );
}
