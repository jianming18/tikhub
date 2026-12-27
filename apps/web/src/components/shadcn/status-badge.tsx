import {
  IconAlertTriangle,
  IconBan,
  IconChecks,
  IconClock,
  IconDeviceFloppy,
  IconLoader,
  IconUserSearch,
  IconWorld,
} from "@tabler/icons-react";
import type { PublishStatus } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { Badge } from "./badge";

const icons = {
  draft: IconDeviceFloppy,
  cancelled: IconBan,
  queued: IconClock,
  running: IconLoader,
  platform_accepted: IconChecks,
  published: IconWorld,
  manual_review: IconUserSearch,
  failed: IconAlertTriangle,
} satisfies Record<PublishStatus, typeof IconClock>;
export function StatusBadge({
  status,
  className,
  label,
}: {
  status: PublishStatus;
  className?: string;
  label?: string;
}) {
  const t = useTranslations("Overview.statuses");
  const Icon = icons[status];
  return (
    <Badge className={className}>
      <Icon size={15} aria-hidden />
      {label ?? t(status)}
    </Badge>
  );
}
