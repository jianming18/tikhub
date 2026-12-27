import { getTranslations } from "next-intl/server";
import { Skeleton } from "@/components/shadcn/skeleton";

export default async function WorkspaceLoading() {
  const t = await getTranslations("Business");
  return (
    <div
      className="flex min-w-0 flex-col gap-4"
      role="status"
      aria-label={t("loading")}
    >
      <Skeleton className="h-7 w-44" />
      <div className="grid min-w-0 grid-cols-4 gap-4">
        <Skeleton className="h-[105px]" />
        <Skeleton className="h-[105px]" />
        <Skeleton className="h-[105px]" />
        <Skeleton className="h-[105px]" />
      </div>
      <div className="flex min-w-0 flex-col gap-3 rounded-panel border border-solid border-border bg-panel p-5">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    </div>
  );
}
