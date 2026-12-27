import { type AdminLogItem, notificationStatusSchema } from "@tikhub/shared";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/shadcn/badge";

type EventRow = Extract<AdminLogItem, { kind: "alert" }>["summary"];

export function DeliveryState({ event }: { event: EventRow }) {
  const t = useTranslations("AdminInsights");
  return (
    <span
      className={
        event.deliveryStatus === notificationStatusSchema.enum.failed
          ? "font-bold text-foreground"
          : undefined
      }
    >
      {t(`deliveryStates.${event.deliveryStatus}`)}
    </span>
  );
}

export function RecoveryState({ event }: { event: EventRow }) {
  const t = useTranslations("AdminInsights");
  return (
    <Badge
      style={{
        color: event.resolvedAt
          ? "var(--color-primary)"
          : "var(--color-foreground)",
      }}
    >
      {t(event.resolvedAt ? "resolved" : "open")}
    </Badge>
  );
}
