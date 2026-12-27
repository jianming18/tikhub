import "./globals.css";

import type { Metadata } from "next";
import { connection } from "next/server";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { QueryProvider } from "@/components/layout/query-provider";
import { Toaster } from "@/components/shadcn/sonner";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Home");
  return {
    title: {
      default: t("title"),
      template: `%s | ${t("title")}`,
    },
    description: t("description"),
  };
}

export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  // Render per request so Next can apply the request CSP nonce.
  await connection();
  const [
    locale,
    { Home, Shell, Auth, ErrorPages, Forbidden, SiteAvailability },
  ] = await Promise.all([getLocale(), getMessages()]);

  return (
    <html lang={locale} suppressHydrationWarning>
      <body>
        <NextIntlClientProvider
          messages={{
            Home,
            Shell,
            Auth,
            ErrorPages,
            Forbidden,
            SiteAvailability,
          }}
        >
          <QueryProvider>{children}</QueryProvider>
          <Toaster />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
