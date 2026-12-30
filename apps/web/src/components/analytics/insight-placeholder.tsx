import { IconChartLine, IconGridDots, IconUsers } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/shadcn/skeleton";

const icons = {
  trend: IconChartLine,
  leaders: IconUsers,
  activity: IconGridDots,
};
export function EmptyPanel({
  kind,
  loading = false,
  error = false,
  disconnected = false,
}: {
  kind: keyof typeof icons;
  loading?: boolean;
  error?: boolean;
  disconnected?: boolean;
}) {
  const t = useTranslations("Analytics"),
    i = useTranslations("Insights");
  const Icon = icons[kind];
  const height = kind === "activity" ? 178 : 250;
  return (
    <section
      className="min-w-0 rounded-panel border border-solid border-border bg-panel p-5 print:break-inside-avoid [&_h2]:m-0 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:leading-[1.55] [&_p]:[overflow-wrap:anywhere]"
      aria-busy={loading}
    >
      <h2>{kind === "trend" ? i("trends") : t(kind)}</h2>
      {loading ? (
        <Skeleton className="mt-2" style={{ height: height }} />
      ) : (
        <div
          className="gap-2 justify-center items-center flex min-w-0 flex-col"
          style={{ minHeight: height }}
        >
          <span className="inline-flex size-[42px] items-center justify-center rounded-full bg-muted">
            <Icon size={22} aria-hidden />
          </span>
          <p className="text-center text-muted-foreground m-0 text-sm">
            {error
              ? t("unavailable")
              : kind === "trend"
                ? disconnected
                  ? t("connectNote")
                  : i("noTrends")
                : t(kind === "activity" ? "emptyActivity" : "emptyLeaders")}
          </p>
        </div>
      )}
    </section>
  );
}
