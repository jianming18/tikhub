import { Skeleton } from "@/components/shadcn/skeleton";

export function OverviewSkeleton() {
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      data-testid="overview-skeleton"
      aria-hidden="true"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 rounded-panel border border-solid border-border bg-panel px-7 pb-[18px] pt-[22px] shadow-panel">
        <div className="flex items-end justify-between gap-8">
          <div className="flex min-w-0 flex-col gap-3">
            <Skeleton className="h-3.5 w-[360px]" />
            <Skeleton className="h-[62px] w-[380px]" />
            <div className="flex gap-2.5">
              <Skeleton className="h-7 w-[142px] rounded-full" />
              <Skeleton className="h-7 w-[128px] rounded-full" />
              <Skeleton className="h-7 w-[156px] rounded-full" />
            </div>
            <Skeleton className="h-3.5 w-[300px]" />
          </div>
          <div className="flex min-w-[340px] flex-col gap-2.5">
            <Skeleton className="h-[62px] rounded-xl" />
            <Skeleton className="h-[62px] rounded-xl" />
          </div>
        </div>
        <Skeleton className="h-9 w-full rounded-none" />
        <div className="flex min-h-0 flex-1 flex-col gap-2.5">
          <Skeleton className="h-4 w-[260px]" />
          <Skeleton className="min-h-[180px] w-full flex-[1.35] rounded-xl" />
          <Skeleton className="h-4 w-[200px]" />
          <Skeleton className="min-h-[120px] w-full flex-[0.9] rounded-xl" />
        </div>
      </div>
    </div>
  );
}
