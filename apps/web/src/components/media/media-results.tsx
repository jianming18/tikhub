import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Card } from "@/components/shadcn/card";
import { Skeleton } from "@/components/shadcn/skeleton";
import {
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/shadcn/table";
import { TableViewport } from "@/components/shadcn/workspace-elements";
import { TableState } from "@/components/workspace/table-state";

export function MediaResults({
  table,
  busy,
  loading,
  feedback,
  children,
}: {
  table: boolean;
  busy: boolean;
  loading: boolean;
  feedback: ReactNode;
  children: ReactNode;
}) {
  const governance = useTranslations("Governance");
  const t = useTranslations("Media");
  const common = useTranslations("Business");
  if (table)
    return (
      <Card className="p-3" aria-busy={busy}>
        <TableViewport
          minWidth={720}
          tabIndex={0}
          role="region"
          aria-label={governance("views.list")}
        >
          <table className="w-full border-collapse text-left text-sm tabular-nums [&_td]:py-1.5 [&_th]:py-1.5">
            <TableHeader>
              <TableRow>
                <TableHead className="w-[36px]" scope="col" />
                <TableHead scope="col">{t("columns.file")}</TableHead>
                <TableHead scope="col">{t("columns.status")}</TableHead>
                <TableHead className="text-right" scope="col">
                  {t("columns.size")}
                </TableHead>
                <TableHead className="text-right" scope="col">
                  {t("columns.duration")}
                </TableHead>
                <TableHead scope="col">{t("columns.schedule")}</TableHead>
                <TableHead scope="col">{t("columns.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading || feedback ? (
                <TableState columns={7} loading={loading}>
                  {feedback}
                </TableState>
              ) : (
                children
              )}
            </TableBody>
          </table>
        </TableViewport>
      </Card>
    );
  if (feedback) return feedback;
  const loadingProps = loading
    ? ({ role: "status", "aria-label": common("loading") } as const)
    : undefined;
  return (
    <div
      className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4"
      aria-busy={busy}
      {...loadingProps}
    >
      {loading
        ? [0, 1, 2, 3, 4, 5].map((key) => (
            <Card key={key}>
              <Skeleton style={{ aspectRatio: "1 / 1" }} />
              <div className="px-3 py-2.5 gap-2 flex min-w-0 flex-col">
                <Skeleton className="h-[16px] w-[45%]" />
              </div>
            </Card>
          ))
        : children}
    </div>
  );
}
