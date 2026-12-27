"use client";

import { useState } from "react";
import { useAdminPolling } from "@/components/admin/admin-ui";
import { StorageOverview } from "@/components/admin/storage-overview";
import { cn } from "@/lib/cn";
import { useWorkspaceQuery } from "@/lib/workspace-api";
import { StorageNodes, storageNodesSchema } from "./StorageNodes";

export function AdminStorage({ onChange }: { onChange: () => void }) {
  const [revision, setRevision] = useState(0);
  const query = useWorkspaceQuery(
    "/api/admin/storage-nodes",
    storageNodesSchema,
    revision,
  );

  useAdminPolling(true, query.reload, query.loading);

  function changed() {
    setRevision((value) => value + 1);
    onChange();
  }

  return (
    <div
      className={cn(
        "flex min-w-0 flex-1 flex-col gap-4 tabular-nums",
        "[&_small]:block [&_small]:text-xs [&_small]:leading-[1.6] [&_small]:text-muted-foreground",
        "[&_table_button:focus-visible]:scroll-mx-2 [&_table_button:focus-visible]:scroll-my-16",
        "[&_table_td]:[overflow-wrap:anywhere] [&_table_th]:[overflow-wrap:anywhere]",
        "[&_table_td:last-child>div]:flex-nowrap max-[47.99375em]:[&_table[data-stacked]_tbody_td]:p-0 max-[47.99375em]:[&_table[data-stacked]_tbody_td]:text-start",
      )}
    >
      <StorageOverview nodeQuery={query} revision={revision} />
      <StorageNodes query={query} onChange={changed} />
    </div>
  );
}
