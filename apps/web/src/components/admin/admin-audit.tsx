"use client";

import {
  auditActionSchema,
  type auditResultSchema,
  r2SyncAuditSchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import type { z } from "zod";
import { availabilityChange } from "./audit-availability";

export function useAuditSummary() {
  const t = useTranslations("AdminInsights");
  const m = useTranslations("AdminInsights.monitor");
  const common = useTranslations("Overview");
  return (row: z.infer<typeof auditResultSchema>["items"][number]) => {
    const summaryItems = Object.entries(row.changeSummary)
      .map(([field, value]) => {
        if (field === "announcementEnabled") return null;
        if (field === "enabled" && value === false) return m("disabled");
        if (value === null || value === false) return null;
        if (Array.isArray(value)) {
          if (value.length === 0) return null;
          return value
            .map((key) => {
              const flag = availabilityChange(key, row.changeSummary);
              if (flag) return t(`summaryFlags.${flag}`);
              const normalized = String(key).replaceAll(".", "_");
              const messageKey = `fields.${normalized}`;
              return t.has(messageKey) ? t(messageKey) : String(key);
            })
            .join(" · ");
        }
        if (field === "resolution") {
          return common.has(`statuses.${value}`)
            ? common(`statuses.${value}`)
            : String(value);
        }
        if (field === "status") {
          return t.has(`userStatuses.${value}`)
            ? t(`userStatuses.${value}`)
            : String(value);
        }
        if (typeof value === "boolean") {
          return t.has(`summaryFlags.${field}`)
            ? t(`summaryFlags.${field}`)
            : field;
        }
        return null;
      })
      .filter((item): item is string => Boolean(item));
    const sync =
      row.actionType === auditActionSchema.enum.request_r2_sync
        ? r2SyncAuditSchema.safeParse(row.changeSummary).data
        : undefined;
    return sync
      ? t(sync.reused ? "syncReused" : "syncCreated", { id: sync.taskId })
      : summaryItems.join(" · ");
  };
}
