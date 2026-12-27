"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import {
  AuthPreviewProvider,
  AuthPreviewSwitches,
} from "@/components/auth/auth-preview";
import { Card } from "@/components/shadcn/card";

import { Brand } from "./brand";

import { SiteNotices } from "./site-notices";

export function AuthShell({
  children,
  mock,
}: {
  children: ReactNode;
  mock: boolean;
}) {
  const t = useTranslations("Home");
  return (
    <AuthPreviewProvider enabled={mock}>
      <div className="grid min-h-dvh grid-cols-1 grid-rows-[auto_auto_1fr_auto] bg-canvas text-foreground">
        <header className="border-0 border-b border-solid border-border bg-sidebar">
          <div className="mx-auto w-full px-8 min-h-16 py-2 max-w-[1200px] flex min-w-0 items-center flex-wrap gap-2 justify-between">
            <Brand href="/" />
            <div className="flex min-w-0 items-center gap-2">
              <AuthPreviewSwitches />
            </div>
          </div>
        </header>
        <div className="mx-auto w-full px-8 max-w-[1200px]">
          <SiteNotices />
        </div>
        <main className="mx-auto grid w-full max-w-[37rem] min-w-0 grid-cols-1 items-center px-4 pt-4 pb-[clamp(2rem,9vh,7rem)] [&_input]:scroll-my-12 [&_button]:scroll-my-12 [&_[role=alert]]:scroll-my-12">
          <Card className="w-full p-8">{children}</Card>
        </main>
        <footer className="flex min-w-0 items-center flex-wrap gap-4 justify-center p-4">
          <a
            href="/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className="text-focus underline underline-offset-2 text-sm"
          >
            {t("privacy")}
          </a>
          <a
            href="/terms"
            target="_blank"
            rel="noopener noreferrer"
            className="text-focus underline underline-offset-2 text-sm"
          >
            {t("terms")}
          </a>
          <a
            href="/privacy#contact"
            target="_blank"
            rel="noopener noreferrer"
            className="text-focus underline underline-offset-2 text-sm"
          >
            {t("support")}
          </a>
        </footer>
      </div>
    </AuthPreviewProvider>
  );
}
