import {
  IconBrandTiktokFilled,
  IconBrandYoutubeFilled,
} from "@tabler/icons-react";
import { type Platform, platformSchema } from "@tikhub/shared";
import { useTranslations } from "next-intl";

export function PlatformMark({
  platform,
  size = 17,
}: {
  platform: Platform;
  size?: number;
}) {
  const t = useTranslations("Overview");
  const youtube = platform === platformSchema.enum.youtube;
  const Icon = youtube ? IconBrandYoutubeFilled : IconBrandTiktokFilled;
  return (
    <span
      role="img"
      aria-label={t(`platform.${platform}`)}
      data-youtube={youtube}
      className="inline-grid flex-none place-items-center rounded-[4px] bg-foreground text-panel data-[youtube=true]:bg-transparent data-[youtube=true]:text-foreground"
      style={{ width: size, height: size }}
    >
      <Icon size={youtube ? size : size * 0.8} aria-hidden="true" />
    </span>
  );
}
