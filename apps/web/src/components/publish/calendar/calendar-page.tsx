"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useDevSession } from "@/lib/dev-session";
import { AccountFeedback } from "../publish-accounts";
import { usePublishDirectory } from "../publish-groups";
import { publishPagesQueryKey } from "../use-publish-pages";
import { PublishCalendar } from "./publish-calendar";

export function CalendarPage() {
  const t = useTranslations("Workspace");
  const router = useRouter();
  const queryClient = useQueryClient();
  const { retryProfile } = useDevSession();
  const { accounts } = usePublishDirectory();

  return (
    <>
      <h1 className="sr-only">{t("calendar.title")}</h1>
      {!accounts.data && <AccountFeedback query={accounts} />}
      <PublishCalendar
        accounts={accounts.data}
        revision={0}
        onCreate={(slot) => {
          const query = new URLSearchParams({
            scheduleDate: slot.date,
            scheduleTime: slot.time,
            scheduleTimeZone: slot.timeZone,
          });
          router.push(`/publish?${query}`);
        }}
        onRefresh={() => {
          void queryClient.invalidateQueries({
            queryKey: publishPagesQueryKey,
          });
          retryProfile();
        }}
      />
    </>
  );
}
