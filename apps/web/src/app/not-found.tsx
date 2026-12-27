import { getTranslations } from "next-intl/server";

export { default } from "@/components/public/not-found-view";
export async function generateMetadata() {
  const t = await getTranslations("ErrorPages");
  return { title: t("notFoundTitle") };
}
