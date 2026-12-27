import { IconDownload, IconLoader } from "@tabler/icons-react";
import {
  type MediaListItem,
  mediaDownloadQuerySchema,
  mediaPreviewSchema,
  paginatedDataSchema,
  publicationWithTargetSchema,
  type SocialAccount,
} from "@tikhub/shared";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/shadcn/button";
import { StatusBadge } from "@/components/shadcn/status-badge";
import {
  BusinessError,
  BusinessLoading,
  PlatformBadge,
  WorkspacePagination,
} from "@/components/workspace/workspace-ui";
import { useDisplayDates } from "@/lib/display-preferences";
import {
  useWorkspaceAction,
  useWorkspaceQuery,
  workspaceRequest,
} from "@/lib/workspace-api";

const historySchema = paginatedDataSchema(publicationWithTargetSchema);
export function MediaHistory({
  file,
  accounts,
}: {
  file: MediaListItem;
  accounts: SocialAccount[];
}) {
  const t = useTranslations("Media");
  const overview = useTranslations("Overview");
  const { timestamp } = useDisplayDates();
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({
    mediaFileId: file.id,
    page: String(page),
    pageSize: "3",
  });
  const history = useWorkspaceQuery(`/api/publish?${params}`, historySchema);
  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-solid border-border pt-3">
      <h2 className="m-0 font-semibold text-base">{t("history")}</h2>
      <BusinessError error={history.error} />
      {history.loading && !history.data && <BusinessLoading />}
      {history.data?.items.length === 0 && (
        <p className="text-muted-foreground m-0 text-xs">{t("noHistory")}</p>
      )}
      {history.data?.items.map((record) => {
        const account = accounts.find((a) => a.id === record.socialAccountId);
        return (
          <Link
            className="block text-inherit no-underline hover:underline [&_time]:block [&_time]:tabular-nums"
            key={record.id}
            href="/calendar"
            prefetch={false}
          >
            <div className="gap-[3px] justify-between flex min-w-0 flex-wrap items-center">
              <PlatformBadge platform={record.platform} size="xs" />
              <StatusBadge
                status={record.status}
                label={overview(`statuses.${record.status}`)}
              />
            </div>
            <p
              className="text-muted-foreground m-0 text-xs"
              title={record.title}
            >
              {account ? `@${account.username}` : record.title || "—"} ·{" "}
              <time dateTime={record.updatedAt}>
                {timestamp(record.updatedAt)}
              </time>
            </p>
          </Link>
        );
      })}
      <WorkspacePagination
        siblings={0}
        boundaries={0}
        total={history.data?.pagination.totalPages}
        value={page}
        onChange={setPage}
      />
    </div>
  );
}

export function DownloadMedia({ file }: { file: MediaListItem }) {
  const t = useTranslations("Media");
  const action = useWorkspaceAction();
  return (
    <>
      <Button
        disabled={action.pending}
        aria-busy={action.pending}
        size="icon"
        variant="outline"
        className="size-[36px]"
        aria-label={t("download")}
        title={t("download")}
        onClick={() =>
          void action.run(async () => {
            const query = new URLSearchParams(
              mediaDownloadQuerySchema.parse({ attachment: "true" }),
            );
            const { url } = await workspaceRequest(
              `/api/media/${encodeURIComponent(file.id)}/presign-download?${query}`,
              mediaPreviewSchema,
              { method: "POST" },
            );
            const link = document.createElement("a");
            link.href = url;
            link.download = file.originalFilename;
            link.referrerPolicy = "no-referrer";
            link.click();
          })
        }
      >
        {action.pending && (
          <IconLoader
            aria-hidden
            size={14}
            className="motion-safe:animate-spin"
          />
        )}
        <IconDownload size={17} />
      </Button>
      <BusinessError error={action.error} />
    </>
  );
}
