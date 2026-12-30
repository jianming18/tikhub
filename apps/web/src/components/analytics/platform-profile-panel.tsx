import type { SocialAccount } from "@tikhub/shared";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { Card } from "@/components/shadcn/card";
import { Avatar, ExpandableText } from "@/components/shadcn/workspace-elements";
import { formatMetric } from "@/lib/overview-format";
import { safePlatformUrl } from "@/lib/platform-url";

export function Description({ text }: { text: string }) {
  const t = useTranslations("Analytics");
  return (
    <ExpandableText maxHeight={66} showLabel={t("more")} hideLabel={t("less")}>
      <p
        className="text-muted-foreground m-0 text-sm"
        style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
      >
        {text}
      </p>
    </ExpandableText>
  );
}

export function PlatformProfilePanel({ account }: { account: SocialAccount }) {
  const t = useTranslations("Analytics");
  const format = useFormatter();
  const locale = useLocale();
  const profile = account.platformProfile;
  const url = safePlatformUrl(profile?.profileUrl, account.platform);
  const avatar =
    account.avatarUrl ?? profile?.avatarSmall ?? profile?.avatarLarge;
  return (
    <Card className="p-4">
      <div className="gap-3 items-start flex min-w-0 ">
        <Avatar src={avatar?.startsWith("https://") ? avatar : null} alt="" />
        <div
          className="min-w-0 gap-[4px] flex-1 flex min-w-0 flex-col"
          style={{ overflowWrap: "anywhere" }}
        >
          <div className="gap-2 justify-between flex min-w-0 flex-wrap items-center">
            <p className="text-muted-foreground m-0 text-xs">
              {t("latestProfile")}
            </p>
            {url && (
              <a
                className="text-focus underline-offset-2 hover:underline text-sm"
                href={url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("profileLink")}
              </a>
            )}
          </div>
          <div className="gap-2 flex min-w-0 flex-wrap items-center">
            <p className="font-semibold m-0 text-sm">{account.displayName}</p>
            {account.username !== account.displayName && (
              <p className="text-muted-foreground m-0 text-sm">
                {account.username}
              </p>
            )}
            {profile?.verified != null && (
              <p className="m-0 text-sm">
                {t(profile.verified ? "verified" : "unverified")}
              </p>
            )}
            {profile?.followingCount != null && (
              <p
                className="m-0 text-sm"
                title={format.number(profile.followingCount)}
              >
                {t("following", {
                  count: formatMetric(profile.followingCount, locale, true),
                })}
              </p>
            )}
          </div>
          {profile?.biography && <Description text={profile.biography} />}
        </div>
      </div>
    </Card>
  );
}
