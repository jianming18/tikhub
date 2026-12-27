"use client";

import { IconAlertTriangle, IconLoader } from "@tabler/icons-react";
import {
  accountDetailsSchema,
  canUpload,
  type SocialAccount,
  socialAccountStatusSchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { z } from "zod";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Skeleton } from "@/components/shadcn/skeleton";
import { StatusBadge } from "@/components/shadcn/status-badge";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import { useDiscardGuard } from "@/components/workspace/use-discard-guard";
import {
  BusinessError,
  BusinessNotice,
} from "@/components/workspace/workspace-ui";
import { useDisplayDates } from "@/lib/display-preferences";
import { useWorkspaceQuery, type WorkspaceError } from "@/lib/workspace-api";
import { AccountPermissions } from "./account-permissions";
import { AccountProfileEditor } from "./account-profile-editor";

type Details = z.infer<typeof accountDetailsSchema>;
export function AccountDetailsDrawer({
  id,
  owner,
  connectedAt,
  paused = false,
  pending = false,
  groups,
  onClose,
  onAuthorize,
  onPause,
  onRemove,
  onChanged,
  busy,
  revision,
  confirming,
  authorizationError,
}: {
  id: string;
  owner?: SocialAccount["owner"];
  connectedAt?: string;
  paused?: boolean;
  pending?: boolean;
  groups: { label: string; value: string }[];
  onClose: () => void;
  onAuthorize: (account: Details["account"]) => void;
  onPause: (account: Details["account"]) => void;
  onRemove: (account: Details["account"]) => void;
  onChanged: () => void;
  busy: boolean;
  revision: number;
  confirming: boolean;
  authorizationError?: WorkspaceError;
}) {
  const t = useTranslations("Governance");
  const accounts = useTranslations("Accounts");
  const common = useTranslations("Business");
  const query = useWorkspaceQuery(
    `/api/accounts/${encodeURIComponent(id)}/details`,
    accountDetailsSchema,
    revision,
  );
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [status, setStatus] = useState({ dirty: false, pending: false });
  const guard = useDiscardGuard(
    t("editProfile"),
    editing && status.dirty,
    editing && status.pending,
  );
  const data = query.data;
  return (
    <OverlayPanel
      sheet
      closeLabel={common("close")}
      open={true}
      dismissOnEscape={!confirming && !guard.confirming}
      dismissOnOutside={!confirming && !guard.confirming}
      onClose={() => {
        if (!confirming) guard.request(onClose);
      }}
      size="lg"
      title={t("accountDetails")}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <BusinessError error={query.error} />
        <BusinessError error={authorizationError} />
        {!data &&
          (["connection", "permissions", "recent", "upcoming"] as const).map(
            (key) => (
              <div className="gap-2 flex min-w-0 flex-col" key={key}>
                <h3 className="m-0 font-semibold text-sm">{t(key)}</h3>
                {query.error ? (
                  <p className="text-muted-foreground m-0">—</p>
                ) : (
                  <Skeleton className="h-[40px]" />
                )}
              </div>
            ),
          )}
        {data && (
          <>
            <div className="gap-3 justify-between flex min-w-0 flex-wrap items-center">
              <div style={{ minWidth: 0, flex: "1 1 14rem" }}>
                <h2
                  className="m-0 font-semibold text-base"
                  style={{ overflowWrap: "anywhere" }}
                >
                  {data.profile.alias ?? data.account.displayName}
                </h2>
                <p className="text-muted-foreground m-0 text-sm">
                  {data.account.displayName} · @{data.account.username} ·{" "}
                  {common(`platforms.${data.account.platform}`)}
                </p>
                {owner && (
                  <p
                    className="text-muted-foreground m-0 text-xs"
                    style={{ overflowWrap: "anywhere" }}
                  >
                    {accounts("ownerLabel", {
                      name: owner.name,
                      email: owner.email,
                    })}
                  </p>
                )}
              </div>
              <Button
                variant="outline"
                onClick={() => {
                  setSaved(false);
                  if (editing) guard.request(() => setEditing(false));
                  else setEditing(true);
                }}
              >
                {editing ? common("back") : t("editProfile")}
              </Button>
            </div>
            {saved && <BusinessNotice>{t("saved")}</BusinessNotice>}
            {editing ? (
              <AccountProfileEditor
                id={id}
                onStatus={setStatus}
                profile={data.profile}
                groups={groups}
                onSaved={() => {
                  setEditing(false);
                  setSaved(true);
                  query.reload();
                  onChanged();
                }}
              />
            ) : (
              <AccountDetailsContent
                data={data}
                connectedAt={connectedAt}
                paused={paused}
                pending={pending}
                busy={busy}
                onAuthorize={() => onAuthorize(data.account)}
                onPause={() => onPause(data.account)}
                onRemove={() => onRemove(data.account)}
              />
            )}
          </>
        )}
      </div>
      {guard.dialog}
    </OverlayPanel>
  );
}

function AccountDetailsContent({
  data,
  connectedAt,
  paused,
  pending,
  onAuthorize,
  onPause,
  onRemove,
  busy,
}: {
  data: Details;
  connectedAt?: string;
  paused: boolean;
  pending: boolean;
  onAuthorize: () => void;
  onPause: () => void;
  onRemove: () => void;
  busy: boolean;
}) {
  const t = useTranslations("Governance");
  const accounts = useTranslations("Accounts");
  const publish = useTranslations("Overview");
  const { timestamp } = useDisplayDates();
  const date = (value: string | null) =>
    value ? timestamp(value) : t("unknown");
  const needsAuth =
    data.authorization.status ===
    socialAccountStatusSchema.enum.reauth_required;
  return (
    <>
      {data.profile.notes && (
        <p
          className="m-0"
          style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}
        >
          {data.profile.notes}
        </p>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Badge>
          {needsAuth ? (
            <IconAlertTriangle size={13} aria-hidden="true" />
          ) : undefined}
          {accounts(`statuses.${data.authorization.status}`)}
        </Badge>
        {paused && <Badge>{t("paused")}</Badge>}
      </div>
      {connectedAt && (
        <p className="m-0 text-sm">
          {accounts("connectedAt", { date: date(connectedAt) })}
        </p>
      )}
      <p className="m-0 text-sm">
        {accounts("lastSynced", { date: date(data.sync.lastSyncedAt) })}
      </p>
      <p className="m-0 text-sm">
        {t("nextSync", { date: date(data.sync.nextSyncAt) })}
      </p>
      {data.sync.historyPending && (
        <p className="text-muted-foreground m-0 text-sm">
          {t("historyPending")}
        </p>
      )}
      <p className="m-0 text-sm">
        {t("expires", { date: date(data.authorization.expiresAt) })}
      </p>
      {data.authorization.status === socialAccountStatusSchema.enum.active && (
        <AccountPermissions
          platform={data.account.platform}
          grantedScopes={data.authorization.grantedScopes}
          busy={busy}
          onAuthorize={
            data.authorization.canReauthorize ? onAuthorize : undefined
          }
        />
      )}
      {(
        [
          ["recent", data.recentPublishes],
          ["upcoming", data.upcomingPublishes],
        ] as const
      ).map(([key, entries]) => (
        <div className="gap-2 flex min-w-0 flex-col" key={key}>
          <h3 className="m-0 font-semibold text-sm">{t(key)}</h3>
          {key === "upcoming" &&
            (needsAuth ||
              !canUpload(
                data.account.platform,
                data.authorization.grantedScopes,
              )) &&
            entries.length > 0 && (
              <div role="alert" className="text-sm text-destructive">
                {t("affected")}
              </div>
            )}
          {!entries.length && (
            <p className="text-muted-foreground m-0 text-sm">
              {t("noEntries")}
            </p>
          )}
          {entries.map((entry) => (
            <div
              className="gap-2 flex min-w-0 flex-wrap items-center"
              key={entry.id}
            >
              <StatusBadge
                status={entry.status}
                label={publish(`statuses.${entry.status}`)}
              />
              <p className="m-0 text-sm">
                {date(key === "recent" ? entry.updatedAt : entry.scheduledAt)}
              </p>
            </div>
          ))}
        </div>
      ))}
      <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2 border-t border-solid border-border pt-4">
        <Button variant="outline" disabled={pending || busy} onClick={onPause}>
          {t(paused ? "resume" : "pause")}
        </Button>
        {data.authorization.canReauthorize && (
          <Button
            disabled={pending || busy}
            aria-busy={busy}
            variant="outline"
            onClick={onAuthorize}
          >
            {busy && (
              <IconLoader
                aria-hidden
                size={14}
                className="motion-safe:animate-spin"
              />
            )}
            {accounts("reauthorize")}
          </Button>
        )}
        <Button
          variant="outline"
          className="text-destructive hover:text-destructive"
          disabled={pending || busy}
          onClick={onRemove}
        >
          {accounts("unlink")}
        </Button>
      </div>
    </>
  );
}
