import { IconArrowUpRight, IconMail } from "@tabler/icons-react";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Brand } from "@/components/layout/brand";
import { getPublicContact } from "@/server/public-site";

import { PublicAnchorLink, PublicButtonLink } from "./public-links";

const sections = [
  ["how-it-works", "workflow"],
  ["features", "features"],
  ["platforms", "platformSupport"],
  ["security", "security"],
  ["faq", "faqTitle"],
] as const;

export async function SupportLink({ email }: { email: string | null }) {
  if (!email) {
    const t = await getTranslations("Home");
    return (
      <span className="text-sm text-muted-foreground">
        {t("supportUnavailable")}
      </span>
    );
  }
  return (
    <a
      href={`mailto:${encodeURIComponent(email).replace("%40", "@")}`}
      className="text-focus underline underline-offset-2"
    >
      {email}
    </a>
  );
}

export async function WorkspaceLink({
  signedIn,
  large,
}: {
  signedIn: boolean;
  large?: boolean;
}) {
  const t = await getTranslations("Home");
  return (
    <PublicButtonLink
      href={signedIn ? "/overview" : "/login"}
      prefetch={false}
      large={large}
    >
      {t(signedIn ? "workspace" : "login")}
      {large && <IconArrowUpRight size={19} aria-hidden="true" />}
    </PublicButtonLink>
  );
}

export async function PublicShell({
  children,
  signedIn,
  supportEmail,
  isHome = false,
}: {
  children: ReactNode;
  signedIn?: boolean;
  supportEmail?: string | null;
  isHome?: boolean;
}) {
  const [t, email] = await Promise.all([
    getTranslations("Home"),
    supportEmail === undefined
      ? getPublicContact().then((contact) => contact?.supportEmail ?? null)
      : supportEmail,
  ]);

  return (
    <div className="flex min-h-svh flex-col app-canvas text-foreground">
      <a
        href="#main-content"
        className="absolute top-2 left-2 z-10 -translate-y-[150%] rounded-control surface-overlay px-4 py-3 text-foreground focus:translate-y-0"
      >
        {t("skip")}
      </a>
      <header className="border-0 border-b border-solid border-border surface-sidebar">
        <div className="mx-auto w-full px-8 grid min-h-16 grid-cols-[1fr_auto_1fr] items-center gap-3 py-2 max-w-[1200px]">
          <Brand href="/" />
          <nav
            aria-label={t("navigation")}
            className="flex flex-wrap justify-center gap-x-8 gap-y-1 text-sm font-semibold [&_a]:text-foreground [&_a]:no-underline [&_a:hover]:underline"
          >
            {sections.map(([id, label]) => (
              <a key={id} href={isHome ? `#${id}` : `/#${id}`}>
                {t(label)}
              </a>
            ))}
          </nav>
          <div className="justify-self-end flex min-w-0 items-center flex-wrap gap-1.5">
            {signedIn !== undefined && <WorkspaceLink signedIn={signedIn} />}
          </div>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="flex-1">
        {children}
      </main>
      <footer className="border-0 border-t border-solid border-border surface-sidebar py-6 wrap-anywhere [&_nav_a]:underline">
        <div className="mx-auto w-full px-8 max-w-[1200px]">
          <div className="flex min-w-0 items-center flex-wrap gap-6 justify-between">
            <Brand href="/" />
            <nav aria-label={t("footerNavigation")}>
              <div className="flex min-w-0 items-center flex-wrap gap-6">
                <PublicAnchorLink href="/privacy">
                  {t("privacy")}
                </PublicAnchorLink>
                <PublicAnchorLink href="/terms">{t("terms")}</PublicAnchorLink>
                <span className="flex min-w-0 items-center gap-1.5">
                  <IconMail size={17} aria-hidden="true" />
                  <span className="m-0 text-sm">{t("support")}</span>
                  <SupportLink email={email} />
                </span>
              </div>
            </nav>
          </div>
          <p className="mt-4 m-0 text-muted-foreground text-sm">
            {t("disclaimer")}
          </p>
        </div>
      </footer>
    </div>
  );
}
