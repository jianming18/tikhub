import { siteSettingsSchema, tourUrl } from "@tikhub/shared";
import { createLogger } from "@tikhub/shared/server";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { mockEnabled } from "@/lib/config";
import { readSetting } from "./database";
import { publicTour } from "./tour";

const logger = createLogger({ service: "web-metadata" });

async function publicDomain() {
  if (mockEnabled) return;
  try {
    const site = (await readSetting("site"))?.valueJson;
    // A requested deployment can fail. Only use the last domain applied by Caddy.
    if (!site?.caddySyncedAt) return;
    const domain = siteSettingsSchema.shape.domain.safeParse(site.domain);
    if (domain.success) return domain.data;
  } catch {
    logger.warn("Public site domain unavailable");
  }
}

export async function publicMetadata(
  page: "home" | "privacy" | "terms",
): Promise<Metadata> {
  const [home, locale, domain, legal] = await Promise.all([
    getTranslations("Home"),
    getLocale(),
    publicDomain(),
    page === "home" ? null : getTranslations(`Legal.${page}`),
  ]);
  const title = legal
    ? `${legal("title")} | ${home("title")}`
    : home("metadataTitle");
  const description = legal ? legal("intro") : home("description");
  const base = { title: { absolute: title }, description };
  if (!domain) return base;
  const origin = `https://${domain}`;
  const url = origin + (page === "home" ? "/" : `/${page}`);
  const tour = await publicTour();
  const first = tour.screens[0];
  const id = first?.id ?? tour.video?.poster;
  const images = id
    ? [{ url: origin + tourUrl(id), alt: first?.title || home("tour.title") }]
    : [];
  return {
    ...base,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      siteName: home("title"),
      locale: locale === "zh" ? "zh_CN" : "en_US",
      title,
      description,
      url,
      images,
    },
    twitter: {
      card: id ? "summary_large_image" : "summary",
      title,
      description,
      images,
    },
  };
}
