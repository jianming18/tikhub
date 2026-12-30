import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

export async function workspaceMetadata(
  page:
    | "overview"
    | "analytics"
    | "publish"
    | "calendar"
    | "media"
    | "accounts"
    | "settings"
    | "admin",
): Promise<Metadata> {
  const t = await getTranslations("Workspace");
  return {
    title: t(`${page}.title`),
    description: t(`${page}.description`),
  };
}

export async function authMetadata(
  page: "login" | "register" | "forgot" | "setup",
): Promise<Metadata> {
  const t = await getTranslations("Auth");
  return {
    robots: { index: false, follow: false },
    title: t(`pages.${page}.title`),
    description: t(`pages.${page}.description`),
  };
}
