"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import type { z } from "zod";
import { Skeleton } from "@/components/shadcn/skeleton";
import { BusinessError } from "@/components/workspace/workspace-ui";
import { useWorkspaceQuery } from "@/lib/workspace-api";

// 只为只读统计保留上一次成功值，切换范围或停用查询时立即丢弃。
export function useChartQuery<T extends z.ZodType>(
  path: string | null,
  schema: T,
  revision = 0,
) {
  const query = useWorkspaceQuery(path, schema, revision);
  return useChartSnapshot(path, query);
}
export function useChartSnapshot<T>(
  path: string | null,
  query: Omit<Result, "data"> & { data: T | undefined },
) {
  const [last, setLast] = useState<{ path: string | null; data?: T }>({ path });
  if (
    last.path !== path ||
    (query.data !== undefined && last.data !== query.data)
  )
    setLast({ path, data: query.data });
  return {
    ...query,
    data: query.data ?? (path && path === last.path ? last.data : undefined),
  };
}

type Result = Pick<
  ReturnType<typeof useWorkspaceQuery>,
  "loading" | "error" | "reload" | "data"
>;
export function ChartRefresh({ query }: { query: Result }) {
  const t = useTranslations("AdminInsights");
  if (!query.data || (!query.loading && !query.error)) return null;
  return (
    <div role="status">
      <div className="m-0 text-xs text-muted-foreground">
        {t(query.error ? "stale" : "tasks.refreshing")}
      </div>
      <BusinessError error={query.error} />
    </div>
  );
}
export function Plot({
  query,
  height,
  children,
}: {
  query: Result;
  height: number;
  children: ReactNode;
}) {
  const t = useTranslations("Business");
  return (
    <div style={{ minWidth: 0, minHeight: height }} aria-busy={query.loading}>
      {query.data ? (
        children
      ) : query.error ? (
        <BusinessError error={query.error} />
      ) : (
        <Skeleton
          style={{ height: height }}
          role="status"
          aria-label={t("loading")}
        />
      )}
    </div>
  );
}
