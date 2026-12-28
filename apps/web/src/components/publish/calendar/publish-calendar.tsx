"use client";

import {
  calendarDate,
  calendarMonth,
  type PublishCalendarItem,
  publishCalendarItemSchema,
  publishTargetSchema,
  type SocialAccount,
} from "@tikhub/shared";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  BusinessError,
  BusinessLoading,
} from "@/components/workspace/workspace-ui";
import { useClientTimeZone, useDisplayDates } from "@/lib/display-preferences";
import { updateSearch } from "@/lib/workspace-search";
import { usePublishPages } from "../use-publish-pages";
import { CalendarChannels } from "./calendar-channels";
import { CalendarDialog } from "./calendar-dialog";
import type { CalendarSlot } from "./calendar-event";
import { CalendarMonth, nextCalendarSlot } from "./calendar-month";
import { CalendarToolbar } from "./calendar-toolbar";

export function PublishCalendar({
  accounts,
  revision,
  onCreate,
  onRefresh,
}: {
  accounts?: SocialAccount[];
  revision: number;
  onCreate: (slot: CalendarSlot) => void;
  onRefresh: () => void;
}) {
  const t = useTranslations("PublishCalendar");
  const { zone } = useDisplayDates();
  const clientZone = useClientTimeZone();
  const [now, setNow] = useState(() => new Date());
  const params = useSearchParams();
  const instant = Number(params.get("anchor"));
  const anchor =
    Number.isSafeInteger(instant) && instant > 0 && instant < 253370764800000
      ? new Date(instant)
      : now;
  const socialAccountId = publishTargetSchema.shape.socialAccountId.safeParse(
    params.get("calAccount"),
  ).data;
  const [opened, setOpened] = useState<PublishCalendarItem>();
  const [todayPulse, setTodayPulse] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const month = calendarMonth(anchor, zone);
  const { from, to, days } = month;
  const search = new URLSearchParams({ from, to });
  if (socialAccountId) search.set("socialAccountId", socialAccountId);
  const data = usePublishPages(
    clientZone ? `/api/publish/calendar?${search}` : "",
    publishCalendarItemSchema,
    revision,
  );
  const visibleItems = data.items?.filter(
    (item) => item.status !== "cancelled",
  );
  const loading = !clientZone || data.loading;
  const notice = (loading || data.error || visibleItems?.length === 0) && (
    <div className="border-b border-solid border-border px-4 py-3">
      {loading && <BusinessLoading />}
      <BusinessError error={data.error} />
      {visibleItems?.length === 0 && (
        <div className="m-0 text-sm text-muted-foreground" role="status">
          {t("emptyMonth")}
        </div>
      )}
    </div>
  );
  const items = visibleItems ?? [];
  const buckets = Map.groupBy(items, (item) =>
    calendarDate(new Date(item.scheduledAt), zone),
  );
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-3 lg:h-[calc(100dvh-7.5rem)] lg:min-h-[38rem] lg:flex-row lg:items-stretch">
        <CalendarChannels
          accounts={accounts}
          selectedId={socialAccountId}
          onSelect={(id) => updateSearch({ calAccount: id ?? null })}
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <CalendarMonth
            key={month.month}
            month={month.month}
            days={days}
            buckets={buckets}
            now={now}
            zone={zone}
            todayPulse={todayPulse}
            onCreate={onCreate}
            onOpen={setOpened}
            notice={notice}
            header={
              <CalendarToolbar
                month={month.month}
                count={visibleItems?.length}
                step={(direction) => {
                  setTodayPulse(0);
                  updateSearch({
                    anchor: Date.parse(
                      calendarMonth(anchor, zone, direction).focus,
                    ),
                  });
                }}
                today={() => {
                  updateSearch({ anchor: null });
                  setTodayPulse((value) => value + 1);
                }}
                onCreate={() => {
                  const liveNow = new Date();
                  const quickSlot = nextCalendarSlot(
                    calendarDate(liveNow, zone),
                    buckets,
                    zone,
                    liveNow,
                  );
                  if (quickSlot) onCreate(quickSlot);
                }}
              />
            }
          />
        </div>
      </div>
      {opened && (
        <CalendarDialog
          key={opened.id}
          item={opened}
          zone={zone}
          onClose={() => setOpened(undefined)}
          onRefresh={onRefresh}
        />
      )}
    </div>
  );
}
