import {
  type AdminStorageNode,
  type ApiError,
  ERROR_CODES,
  type ErrorCode,
  r2CooldownSchema,
  r2SyncSchema,
} from "@tikhub/shared";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { Button } from "@/components/shadcn/button";
import { fetchApi } from "@/lib/api-fetch";
import { useDisplayDates } from "@/lib/display-preferences";
import { formatAdminDate } from "./admin-ui";

type Node = Pick<AdminStorageNode, "id" | "name" | "bucket">;
export type SyncResult = Node &
  ({ taskId: string } | { code: ErrorCode | "NETWORK"; retryAt?: string });

export async function requestSync({
  id,
  name,
  bucket,
}: Node): Promise<SyncResult> {
  const node = { id, name, bucket };
  try {
    const response = await fetchApi(
      `/api/admin/storage-nodes/${encodeURIComponent(id)}/sync`,
      r2SyncSchema,
      { method: "POST" },
    );
    if (response.ok) return { ...node, taskId: response.data.taskId };
    const { code, details }: ApiError["error"] = response.error;
    const retryAt =
      code === ERROR_CODES.SYNC_COOLDOWN_ACTIVE
        ? r2CooldownSchema.safeParse(details).data?.retryAt
        : undefined;
    return { ...node, code, retryAt };
  } catch {
    // 响应丢失时任务可能已入队，先核对审计，不能自动重发。
    return { ...node, code: "NETWORK" };
  }
}

export function SyncFeedback({
  results,
  pending,
  eligible,
  retry,
}: {
  results: SyncResult[];
  pending: boolean;
  eligible: AdminStorageNode[];
  retry: (node: AdminStorageNode) => void;
}) {
  const t = useTranslations("Admin.Storage");
  const common = useTranslations("Business");
  const locale = useLocale();
  const { zone } = useDisplayDates();
  const origin = useRef<{ button: HTMLButtonElement; scroll: number } | null>(
    null,
  );
  useEffect(() => {
    const saved = origin.current;
    if (!saved) return;
    const frame = requestAnimationFrame(() => {
      saved.button.focus({ preventScroll: true });
      window.scrollTo({ top: saved.scroll, behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const accepted = results.filter((row) => "taskId" in row).length;
  function reason(row: Extract<SyncResult, { code: unknown }>) {
    if (row.retryAt)
      return t("syncCooldown", {
        time: formatAdminDate(row.retryAt, locale, zone),
      });
    switch (row.code) {
      case "NETWORK":
        return t("syncUnknown");
      case ERROR_CODES.INTERNAL_ERROR:
        return t("syncServer");
      case ERROR_CODES.STORAGE_NODE_UNAVAILABLE:
        return t("syncUnavailable");
      default:
        return common.has(`errors.${row.code}`)
          ? common(`errors.${row.code}`)
          : t("syncServer");
    }
  }
  return (
    <div
      className="flex min-w-0 flex-col gap-[4px]"
      role="status"
      aria-live="polite"
      style={{ overflowWrap: "anywhere" }}
    >
      <div className="m-0 text-sm font-semibold">
        {t("queued", { count: accepted })}
      </div>
      {results.map((row) => {
        const success = "taskId" in row;
        const node = eligible.find((n) => n.id === row.id);
        const canRetry =
          !success &&
          (row.code === ERROR_CODES.SYNC_COOLDOWN_ACTIVE ||
            row.code === ERROR_CODES.RATE_LIMITED ||
            row.code === ERROR_CODES.QUEUE_UNAVAILABLE);
        return (
          <div
            className="flex min-w-0 items-center flex-wrap gap-2"
            key={row.id}
          >
            <div className="m-0 text-sm">
              {row.name} · {row.bucket} ·{" "}
              {success ? t("syncAccepted", { id: row.taskId }) : reason(row)}
            </div>
            {success && (
              <Button
                size="sm"
                variant="outline"
                aria-label={t("viewSyncFor", { name: row.name })}
                onClick={(event) => {
                  origin.current = {
                    button: event.currentTarget,
                    scroll: window.scrollY,
                  };
                  const params = new URLSearchParams({
                    panel: "jobs",
                    jobId: row.taskId,
                    fromStorage: row.id,
                  });
                  window.history.pushState(null, "", `/admin?${params}`);
                }}
              >
                {t("viewSync")}
              </Button>
            )}
            {canRetry && node && (
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                aria-label={t("retrySync", { name: row.name })}
                onClick={() => retry(node)}
              >
                {common("retry")}
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}

// 刷新任务直达链接后原结果区不存在，返回时按节点 ID 定位。
export function useStorageReturn(ready: boolean, hasResults: boolean) {
  const params = useSearchParams();
  const id = params.get("nodeId");
  useEffect(() => {
    if (!id || !ready || hasResults) return;
    const target =
      document.getElementById(`storage-node-${id}`) ??
      document.getElementById("storage-search");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }, [id, ready, hasResults]);
}
