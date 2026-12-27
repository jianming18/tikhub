"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  aiSettingsSchema,
  mediaListItemSchema,
  resolveCalendarTime,
  timezoneSchema,
} from "@tikhub/shared";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Skeleton } from "@/components/shadcn/skeleton";
import { useDevSession } from "@/lib/dev-session";
import { useWorkspaceQuery } from "@/lib/workspace-api";
import type { CalendarSlot } from "./calendar/calendar-event";
import { AccountFeedback, type PublishAccounts } from "./publish-accounts";
import { PublishComposer } from "./publish-composer";
import { PublishGroups, usePublishDirectory } from "./publish-groups";
import { publishPagesQueryKey } from "./use-publish-pages";

function parseSlot(search: URLSearchParams): CalendarSlot | undefined {
  const date = search.get("scheduleDate");
  const time = search.get("scheduleTime");
  const timeZone = search.get("scheduleTimeZone");
  if (
    !date ||
    !time ||
    !timeZone ||
    !timezoneSchema.safeParse(timeZone).success
  )
    return undefined;
  return resolveCalendarTime(date, time, timeZone).kind === "valid"
    ? { date, time, timeZone }
    : undefined;
}

export function PublishWorkspace() {
  const { accounts, groups } = usePublishDirectory();
  return (
    <PublishGroups value={groups}>
      <PublishContent accounts={accounts} />
    </PublishGroups>
  );
}

function PublishContent({ accounts }: { accounts: PublishAccounts }) {
  const { retryProfile } = useDevSession();
  const queryClient = useQueryClient();
  const search = useSearchParams();
  const urlMediaId = search.get("mediaId");
  const [mediaId, setMediaId] = useState<string | null>(urlMediaId);
  useEffect(() => {
    if (!urlMediaId) return;
    setMediaId(urlMediaId);
    const params = new URLSearchParams(search.toString());
    params.delete("mediaId");
    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      query ? `/publish?${query}` : "/publish",
    );
  }, [urlMediaId, search]);

  const [slot] = useState<CalendarSlot | undefined>(() => parseSlot(search));
  const requested = useWorkspaceQuery(
    mediaId ? `/api/media/${encodeURIComponent(mediaId)}` : null,
    mediaListItemSchema,
  );
  const ai = useWorkspaceQuery("/api/ai/availability", aiSettingsSchema);

  function changed() {
    void queryClient.invalidateQueries({ queryKey: publishPagesQueryKey });
  }

  return (
    <>
      {!accounts.data && (
        <div className="flex min-w-0 flex-col gap-3">
          <AccountFeedback query={accounts} />
          {accounts.loading && (
            <div className="grid min-w-0 grid-cols-2 gap-4" aria-busy="true">
              <div className="flex min-w-0 flex-col gap-4">
                <Skeleton style={{ height: 115 }} />
                <Skeleton style={{ height: 186 }} />
                <Skeleton style={{ height: 132 }} />
              </div>
              <Skeleton style={{ height: 465 }} className="hidden lg:flex" />
            </div>
          )}
        </div>
      )}
      {accounts.data && (
        <PublishComposer
          key={mediaId ?? "empty"}
          requested={requested}
          aiEnabled={ai.data?.aiEnabled}
          accounts={accounts.data}
          initialAccountId={search.get("accountId")}
          slot={slot}
          onChange={changed}
          onSubmitted={retryProfile}
        />
      )}
    </>
  );
}
