import {
  IconBrandTiktok,
  IconBrandYoutube,
  IconCalendarTime,
  IconLanguage,
  IconShieldCheck,
} from "@tabler/icons-react";
import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { publicRegistration } from "@/server/public-site";
import { publicTour } from "@/server/tour";
import { PermissionSummary } from "./permissions";
import { ProductTour } from "./product-tour";

import { PublicAnchorLink, PublicButtonLink } from "./public-links";
import { WorkspaceLink } from "./public-shell";

const workflow = ["connect", "publish", "measure"] as const;

const features = [
  { key: "schedule", icon: IconCalendarTime },
  { key: "writing", icon: IconLanguage },
] as const;

const platforms = [
  { key: "tiktok", icon: IconBrandTiktok },
  { key: "youtube", icon: IconBrandYoutube },
] as const;

export async function Landing({ signedIn }: { signedIn: boolean }) {
  const [t, business, registration, auth] = await Promise.all([
    getTranslations("Home"),
    getTranslations("Business"),
    signedIn ? null : publicRegistration(),
    getTranslations("Auth"),
  ]);

  const tour = await publicTour();
  const hasTour = !!tour.video || tour.screens.length > 0;
  return (
    <div className="mx-auto w-full px-8 max-w-[1200px]">
      <section aria-labelledby="hero-title" className="py-20 text-center">
        <div className="flex min-w-0 flex-col gap-6 items-center">
          <Badge className="text-sm">{t("badge")}</Badge>
          <h1
            id="hero-title"
            className="max-w-[min(100%,24ch)] text-[4rem] leading-[1.14] tracking-[-0.045em] text-balance wrap-anywhere [&_span]:text-focus m-0 font-bold"
          >
            {t.rich("headline", { accent: (chunks) => <span>{chunks}</span> })}
          </h1>
          <p className="max-w-[54ch] text-[1.2rem] text-balance m-0 text-muted-foreground">
            {t("description")}
          </p>
          <div className="empty:hidden flex min-w-0 items-center flex-wrap gap-2 justify-center">
            {registration === "open" ? (
              <PublicButtonLink href="/register" large>
                {auth("register")}
              </PublicButtonLink>
            ) : (
              registration !== "failed" &&
              registration !== "unavailable" && (
                <WorkspaceLink signedIn={signedIn} large />
              )
            )}
            {hasTour && (
              <Button variant="outline" asChild className="h-11 px-6 text-base">
                <a href="#tour">{t("tour.title")}</a>
              </Button>
            )}
          </div>
          {registration && registration !== "open" && (
            <p role="status" className="m-0 text-sm">
              {t(`registration.${registration}`)}
            </p>
          )}
          {hasTour && <ProductTour content={tour} />}
        </div>
      </section>

      <section
        id="how-it-works"
        aria-labelledby="workflow-title"
        className="mb-20 scroll-mt-5 [&_h2]:text-[2.35rem] [&_h2]:tracking-tight"
      >
        <h2 id="workflow-title" className="m-0 font-bold text-2xl">
          {t("workflow")}
        </h2>
        <ol className="m-0 mt-6 list-none p-0 [&>*+*]:border-0 [&>*+*]:border-l [&>*+*]:border-solid [&>*+*]:border-border [&>*+*]:pl-6 grid grid-cols-3 gap-4">
          {workflow.map((key, index) => (
            <li key={key}>
              <div className="flex min-w-0 flex-col gap-2">
                <p className="m-0 text-focus text-xs font-semibold">
                  {t("step", { number: index + 1 })}
                </p>
                <h3 className="m-0 font-bold text-base">
                  {t(`steps.${key}.title`)}
                </h3>
                <p className="m-0 text-muted-foreground text-sm">
                  {t(`steps.${key}.body`)}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section
        id="features"
        aria-labelledby="features-title"
        className="mb-20 scroll-mt-5 [&_h2]:text-[2.35rem] [&_h2]:tracking-tight"
      >
        <h2 id="features-title" className="m-0 font-bold text-2xl">
          {t("features")}
        </h2>
        <Card className="mt-4 p-5">
          <div className="[&>*+*]:border-0 [&>*+*]:border-l [&>*+*]:border-solid [&>*+*]:border-border [&>*+*]:pl-6 grid grid-cols-2 gap-6">
            {features.map(({ key, icon: Icon }) => (
              <div key={key} className="flex min-w-0 flex-col gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Icon size={18} aria-hidden />
                  <h3 className="m-0 font-bold text-base">
                    {t(`capabilities.${key}.title`)}
                  </h3>
                </div>
                <p className="m-0 text-muted-foreground text-sm">
                  {t(`capabilities.${key}.body`)}
                </p>
              </div>
            ))}
          </div>
        </Card>
      </section>

      <section
        id="platforms"
        aria-labelledby="platforms-title"
        className="mb-20 scroll-mt-5 [&_h2]:text-[2.35rem] [&_h2]:tracking-tight"
      >
        <h2 id="platforms-title" className="m-0 font-bold text-2xl">
          {t("platformSupport")}
        </h2>
        <div className="mt-6 grid grid-cols-2 gap-4">
          {platforms.map(({ key, icon: Icon }) => (
            <Card key={key} className="p-5">
              <div className="mb-3 flex min-w-0 items-center flex-wrap gap-4">
                <Icon aria-hidden />
                <h3 className="m-0 font-bold text-base">
                  {business(`platforms.${key}`)}
                </h3>
              </div>
              <PermissionSummary platform={key} />
            </Card>
          ))}
        </div>
      </section>
      <section
        id="security"
        aria-labelledby="security-title"
        className="mb-20 scroll-mt-5 [&_h2]:text-[2.35rem] [&_h2]:tracking-tight flex items-start gap-6 p-10 [&_p]:max-w-[71ch] min-w-0 rounded-panel border border-solid border-border bg-panel text-foreground shadow-panel"
      >
        <span
          aria-hidden="true"
          className="inline-flex shrink-0 items-center justify-center rounded-control bg-muted text-foreground size-[54px]"
        >
          <IconShieldCheck size={30} />
        </span>
        <div className="flex min-w-0 flex-col gap-3 items-start">
          <h2 id="security-title" className="m-0 font-bold text-2xl">
            {t("security")}
          </h2>
          <p className="m-0 text-muted-foreground">{t("securityBody")}</p>
          <div className="flex min-w-0 items-center flex-wrap gap-4">
            <PublicAnchorLink href="/privacy">
              {t("viewPrivacy")}
            </PublicAnchorLink>
            <PublicAnchorLink href="/privacy#revoke">
              {t("revoke")}
            </PublicAnchorLink>
          </div>
        </div>
      </section>
      <section
        id="faq"
        aria-labelledby="faq-title"
        className="mb-20 scroll-mt-5 [&_h2]:text-[2.35rem] [&_h2]:tracking-tight"
      >
        <h2 id="faq-title" className="m-0 font-bold text-2xl">
          {t("faqTitle")}
        </h2>
        <div className="[&_section]:border-0 [&_section]:border-t [&_section]:border-solid [&_section]:border-border [&_section:last-of-type]:border-b mt-4 flex min-w-0 flex-col gap-0">
          {(
            ["signup", "access", "schedule", "metrics", "ai", "remove"] as const
          ).map((key) => (
            <section key={key} className="py-4">
              <h3 className="m-0 mb-2 text-base font-semibold">
                {t(`faq.${key}.q`)}
              </h3>
              <p className="m-0 text-muted-foreground text-sm">
                {t(`faq.${key}.a`)}
              </p>
            </section>
          ))}
          <div className="mt-4 flex min-w-0 items-center flex-wrap gap-4">
            <PublicAnchorLink href="/privacy#disconnect">
              {t("disconnect")}
            </PublicAnchorLink>
            <PublicAnchorLink href="/privacy#delete">
              {t("delete")}
            </PublicAnchorLink>
            <PublicAnchorLink href="/privacy#contact">
              {t("support")}
            </PublicAnchorLink>
          </div>
        </div>
      </section>
    </div>
  );
}
