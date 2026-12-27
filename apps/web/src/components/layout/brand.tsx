import { IconVideo } from "@tabler/icons-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

export function Brand({
  href = "/overview",
  compact,
}: {
  href?: string;
  compact?: boolean;
}) {
  const shell = useTranslations("Shell");
  const t = useTranslations("Home");
  return (
    <Link
      data-compact={compact || undefined}
      aria-label={t("title")}
      href={href}
      className={
        href === "/"
          ? "inline-flex w-fit max-w-full rounded-control text-foreground no-underline"
          : "inline-flex w-full border-0 border-b border-solid border-border pb-3.5 text-foreground no-underline data-compact:justify-center"
      }
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden="true"
          data-compact={compact || undefined}
          className="inline-flex shrink-0 items-center justify-center rounded-control bg-primary text-primary-foreground size-[38px] data-compact:size-9"
        >
          <IconVideo size={22} stroke={1.8} />
        </span>
        {!compact && (
          <div>
            <p className="m-0 text-lg font-bold leading-tight">{t("title")}</p>
            {href !== "/" && (
              <p className="m-0 text-[10px] text-muted-foreground">
                {shell("tagline")}
              </p>
            )}
          </div>
        )}
      </div>
    </Link>
  );
}
