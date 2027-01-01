import { legalVersions } from "@tikhub/shared";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { getPublicContact, hasPublicSession } from "@/server/public-site";

import { PublicAnchorLink } from "./public-links";
import { PublicShell, SupportLink } from "./public-shell";

const sections = {
  privacy: [
    "collection",
    "use",
    "disclosure",
    "platforms",
    "retention",
    "disconnect",
    "revoke",
    "delete",
    "contact",
  ],
  terms: ["service", "content", "accounts", "availability", "contact"],
} as const;

export async function LegalPage({ policy }: { policy: keyof typeof sections }) {
  const auth = await getTranslations("Auth");
  const [t, contact, signedIn] = await Promise.all([
    getTranslations(`Legal.${policy}`),
    getPublicContact(),
    hasPublicSession(),
  ]);
  const email = contact?.supportEmail ?? null;
  const dates = contact?.[policy];
  const external = (href: string) => (chunks: ReactNode) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-focus underline underline-offset-2"
    >
      {chunks}
    </a>
  );
  const internal = (href: string) => (chunks: ReactNode) => (
    <PublicAnchorLink href={href}>{chunks}</PublicAnchorLink>
  );
  const links = {
    accounts: internal("/accounts"),
    settings: internal("/settings"),
    privacy: internal("/privacy"),
    tiktokTerms: external("https://www.tiktok.com/legal/terms-of-service"),
    tiktokHelp: external(
      "https://support.tiktok.com/en/safety-hc/account-and-user-safety/connect-to-third-party-apps",
    ),
    tiktokGuidelines: external("https://www.tiktok.com/community-guidelines"),
    tiktokCopyright: external(
      "https://www.tiktok.com/legal/page/global/copyright-policy/en",
    ),
    googleData: external(
      "https://developers.google.com/terms/api-services-user-data-policy",
    ),
    googlePrivacy: external("https://policies.google.com/privacy"),
    googlePermissions: external(
      "https://security.google.com/settings/security/permissions",
    ),
    youtubeTerms: external("https://www.youtube.com/t/terms"),
    youtubeApiTerms: external(
      "https://developers.google.com/youtube/terms/api-services-terms-of-service",
    ),
    youtubeGuidelines: external(
      "https://www.youtube.com/howyoutubeworks/policies/community-guidelines/",
    ),
    youtubeCopyright: external(
      "https://support.google.com/youtube/answer/2797466",
    ),
    email: () => <SupportLink email={email} />,
  };

  return (
    <PublicShell signedIn={signedIn} supportEmail={email}>
      <div className="w-full page-gutter">
        <div className="mx-auto w-full max-w-[54rem] py-20 wrap-anywhere [&_h1]:text-6xl [&_h1]:tracking-tight">
          <h1 className="m-0 font-bold text-2xl">{t("title")}</h1>
          <p className="m-0 text-muted-foreground text-sm">
            {auth("policyVersion", { version: legalVersions[policy] })}
          </p>
          {contact?.operatorName && (
            <p className="m-0 text-sm wrap-anywhere">
              {auth("operatorName", { name: contact.operatorName })}
            </p>
          )}
          {dates && (
            <p className="m-0 text-muted-foreground text-sm">
              {auth("policyDates", {
                effective: dates.effectiveOn,
                updated: dates.updatedOn,
              })}
            </p>
          )}
          <p className="mt-3 m-0 max-w-[70ch] text-muted-foreground">
            {t("intro")}
          </p>
          <nav
            aria-label={auth("policySections")}
            className="mt-4 flex min-w-0 items-center flex-wrap gap-3"
          >
            {sections[policy].map((section) => (
              <a
                key={section}
                href={`#${section}`}
                className="text-focus underline underline-offset-2 text-sm"
              >
                {t(`${section}.title`)}
              </a>
            ))}
          </nav>
          <article className="mt-6 p-10 wrap-anywhere [&_p]:max-w-[70ch] [&_section]:scroll-mt-4 [&_section+section]:border-0 [&_section+section]:border-t [&_section+section]:border-solid [&_section+section]:border-divider [&_section+section]:pt-6 min-w-0 rounded-panel surface-frosted text-foreground">
            <div className="flex min-w-0 flex-col gap-6">
              {sections[policy].map((section) => (
                <section key={section} id={section} tabIndex={-1}>
                  <h2 className="mb-2 m-0 font-bold text-xl">
                    {t(`${section}.title`)}
                  </h2>
                  <p className="m-0 text-sm leading-7">
                    {t.rich(`${section}.body`, links)}
                  </p>
                </section>
              ))}
            </div>
          </article>
        </div>
      </div>
    </PublicShell>
  );
}
